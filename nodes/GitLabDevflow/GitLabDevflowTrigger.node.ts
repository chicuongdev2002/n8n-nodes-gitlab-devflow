import {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
	NodeConnectionTypes,
} from 'n8n-workflow';
import { ACTIVITY_KINDS, simplifyEvent } from './ActivityFunctions';
import { CREDENTIAL, ProjectRef, gitlabRequest, listProjects, simplifyPipeline, simplifyTodo, splitList } from './GenericFunctions';

const DEFAULT_KINDS = ['comment', 'issue_closed', 'issue_opened', 'mr_approved', 'mr_closed', 'mr_merged', 'mr_opened', 'mr_updated', 'push', 'ref_created', 'ref_deleted'];
const TODO_ACTIONS = ['approval_required', 'assigned', 'build_failed', 'directly_addressed', 'marked', 'mentioned', 'review_requested', 'unmergeable'];
const REF_KINDS = ['push', 'ref_created', 'ref_deleted'];
/** How far back each poll looks. Older activity was already seen by an earlier poll. */
const WINDOW_MS = 2 * 86400000;

export class GitLabDevflowTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'GitLab DevFlow Trigger',
		name: 'gitLabDevflowTrigger',
		icon: { light: 'file:gitlab.svg', dark: 'file:gitlab.svg' },
		group: ['trigger'],
		version: 1,
		polling: true,
		subtitle: '={{$parameter["source"]}}',
		description:
			'Starts the workflow on new GitLab activity: commits, merge requests, comments, to-dos or pipelines. Polls the API, so no webhook or Maintainer role is needed.',
		defaults: { name: 'GitLab DevFlow Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL, required: true }],
		properties: [
			{
				displayName: 'Watch',
				name: 'source',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Project Activity',
						value: 'activity',
						description: 'Everything that happens in the projects: pushes, branches, merge requests, comments, issues',
					},
					{
						name: 'My New To-Dos',
						value: 'todos',
						description: 'Review requests, mentions and assignments for you',
					},
					{
						name: 'Pipelines',
						value: 'pipelines',
						description: 'Pipelines that finish with the chosen statuses',
					},
				],
				default: 'activity',
			},
			{
				displayName: 'Projects',
				name: 'projects',
				type: 'string',
				default: '',
				placeholder: 'shop-api, shop-admin, group/other-project',
				description:
					'Comma-separated project names, paths or URLs. Leave empty for every project you are a member of (only projects with recent activity are checked).',
			},
			{
				displayName: 'Activities',
				name: 'kinds',
				type: 'multiOptions',
				options: ACTIVITY_KINDS,
				default: ['comment', 'issue_closed', 'issue_opened', 'mr_approved', 'mr_closed', 'mr_merged', 'mr_opened', 'mr_updated', 'push', 'ref_created', 'ref_deleted'],
				description: 'Which kinds of activity start the workflow',
				displayOptions: { show: { source: ['activity'] } },
			},
			{
				displayName: 'To-Do Types',
				name: 'todoActions',
				type: 'multiOptions',
				options: [
					{ name: 'Approval Required', value: 'approval_required' },
					{ name: 'Assigned', value: 'assigned' },
					{ name: 'Build Failed', value: 'build_failed' },
					{ name: 'Directly Addressed', value: 'directly_addressed' },
					{ name: 'Marked', value: 'marked' },
					{ name: 'Mentioned', value: 'mentioned' },
					{ name: 'Review Requested', value: 'review_requested' },
					{ name: 'Unmergeable', value: 'unmergeable' },
				],
				default: ['approval_required', 'assigned', 'build_failed', 'directly_addressed', 'marked', 'mentioned', 'review_requested', 'unmergeable'],
				displayOptions: { show: { source: ['todos'] } },
			},
			{
				displayName: 'Pipeline Statuses',
				name: 'statuses',
				type: 'multiOptions',
				options: [
					{ name: 'Canceled', value: 'canceled' },
					{ name: 'Failed', value: 'failed' },
					{ name: 'Success', value: 'success' },
				],
				default: ['failed'],
				displayOptions: { show: { source: ['pipelines'] } },
			},
			{
				displayName: 'Branches',
				name: 'branches',
				type: 'string',
				default: '',
				placeholder: 'main, develop',
				description:
					'Comma-separated branch or tag names. Leave empty for all. For Project Activity it filters pushes and branch/tag events; merge requests and comments always pass.',
				displayOptions: { show: { source: ['activity', 'pipelines'] } },
			},
			{
				displayName: 'Ignore My Own Activity',
				name: 'ignoreMine',
				type: 'boolean',
				default: true,
				description: 'Whether to skip what you did yourself (your pushes, your comments, your pipelines)',
				displayOptions: { show: { source: ['activity', 'pipelines'] } },
			},
			{
				displayName: 'Ignore Users',
				name: 'ignoreUsers',
				type: 'string',
				default: '',
				placeholder: 'renovate-bot, ci-bot',
				description: 'Comma-separated usernames whose activity is skipped, e.g. bots',
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const source = this.getNodeParameter('source') as string;
		const state = this.getWorkflowStaticData('node') as IDataObject;
		const manual = this.getMode() === 'manual';
		const now = Date.now();
		// The first real poll only records where we are, so activation does not replay history.
		const firstRun = !state.initialised;
		// Projects seen for the first time later on only report what happened after the last poll.
		const lastPoll = Date.parse(String(state.lastPollAt ?? '')) || now;
		const credentials = await this.getCredentials(CREDENTIAL);
		const server = String(credentials.server || 'https://gitlab.com').trim().replace(/\/+$/, '');
		const ignored = new Set(splitList(this.getNodeParameter('ignoreUsers', '')).map((u) => u.toLowerCase()));
		const cache = new Map<string, ProjectRef>();
		const out: IDataObject[] = [];
		let me: string | undefined;
		const myName = async () => (me ??= ((await gitlabRequest.call(this, 'GET', '/user')) as IDataObject).username as string);
		const projectsParam = this.getNodeParameter('projects', '') as string;

		if (source === 'todos') {
			const actions = this.getNodeParameter('todoActions', TODO_ACTIONS) as string[];
			const only = splitList(projectsParam).length
				? new Set((await listProjects.call(this, projectsParam, 0, cache, new Date(0))).map((p) => p.path))
				: undefined;
			const todos = (await gitlabRequest.call(this, 'GET', '/todos', { state: 'pending', per_page: 100 })) as any[];
			const last = Number(state.lastTodo ?? 0);
			state.lastTodo = Math.max(last, ...todos.map((t) => t.id));
			let fresh = todos.filter(
				(t) =>
					actions.includes(t.action_name) &&
					(!only || only.has(t.project?.path_with_namespace)) &&
					!ignored.has(String(t.author?.username ?? '').toLowerCase()),
			);
			fresh = manual ? fresh.slice(0, 5) : fresh.filter((t) => t.id > last);
			out.push(...fresh.reverse().map((t) => ({ source: 'todo', ...simplifyTodo(t) })));
		} else {
			const projects = await listProjects.call(this, projectsParam, 0, cache, new Date(now - WINDOW_MS));
			const branches = new Set(splitList(this.getNodeParameter('branches', '')));
			const ignoreMine = this.getNodeParameter('ignoreMine', true) as boolean;
			if (ignoreMine) ignored.add(String(await myName()).toLowerCase());
			const lastIds = (state.lastIds ?? {}) as IDataObject;
			const seenPipelines = (state.seenPipelines ?? {}) as IDataObject;
			const since = new Date(now - WINDOW_MS);

			for (const project of projects) {
				const known = project.path in lastIds || project.path in seenPipelines;
				let items: IDataObject[];

				if (source === 'activity') {
					const kinds = this.getNodeParameter('kinds', DEFAULT_KINDS) as string[];
					const last = Number(lastIds[project.path] ?? 0);
					// "after" is an exclusive date; going one day further back covers polls across midnight.
					const after = new Date(since.getTime() - 86400000).toISOString().slice(0, 10);
					const events = (await gitlabRequest.call(this, 'GET', `/projects/${project.id}/events`, { after, per_page: 100, sort: 'desc' })) as any[];
					lastIds[project.path] = Math.max(last, ...events.map((e) => Number(e.id)));
					items = events
						.filter((e) => (known ? Number(e.id) > last : Date.parse(e.created_at) > lastPoll) || manual)
						.map((e) => simplifyEvent(e, project, server))
						.filter((x) => kinds.includes(x.kind as string))
						.filter((x) => !branches.size || !REF_KINDS.includes(x.kind as string) || branches.has(String(x.ref)));
				} else {
					const statuses = this.getNodeParameter('statuses', ['failed']) as string[];
					const pipelines = (await gitlabRequest.call(this, 'GET', `/projects/${project.id}/pipelines`, {
						ref: branches.size === 1 ? [...branches][0] : '',
						per_page: 50,
						order_by: 'id',
						sort: 'desc',
						updated_after: since.toISOString(),
					})) as any[];
					// A pipeline is reported once, when it reaches a status we watch.
					const seen = new Set((seenPipelines[project.path] as number[] | undefined) ?? []);
					const done = pipelines.filter((p) => statuses.includes(p.status) && (!branches.size || branches.has(p.ref)));
					items = done
						.filter((p) => !seen.has(p.id) && (known || manual || Date.parse(p.updated_at) > lastPoll))
						.map((p) => ({ source: 'pipeline', ...simplifyPipeline(p, project.path) }));
					seenPipelines[project.path] = [...seen, ...done.map((p) => p.id).filter((id) => !seen.has(id))].slice(-200);
				}

				items = items.filter((x) => !ignored.has(String(x.author ?? x.user ?? '').toLowerCase()));
				if (manual) items = items.slice(0, 5);
				out.push(...items.reverse());
			}
			state.lastIds = lastIds;
			state.seenPipelines = seenPipelines;
		}

		if (manual) return [this.helpers.returnJsonArray(out.length ? out : [{ message: 'No matching activity in the last two days' }])];
		state.initialised = true;
		state.lastPollAt = new Date(now).toISOString();
		if (firstRun || !out.length) return null;
		return [this.helpers.returnJsonArray(out)];
	}
}
