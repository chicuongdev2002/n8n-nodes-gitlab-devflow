import {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';
import { ACTIVITY_KINDS, simplifyEvent } from './ActivityFunctions';
import { CREDENTIAL, ProjectRef, gitlabRequest, resolveProject, simplifyPipeline, simplifyTodo } from './GenericFunctions';

const ALL_KINDS = ACTIVITY_KINDS.map((k) => k.value).filter((k) => k !== 'member' && k !== 'other');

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
						description: 'Review requests, mentions and assignments for you, across every project',
					},
					{
						name: 'Pipelines',
						value: 'pipelines',
						description: 'Pipelines that finish with the chosen statuses in the projects',
					},
				],
				default: 'activity',
			},
			{
				displayName: 'Projects',
				name: 'projects',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'shop-api, shop-admin, group/other-project',
				description: 'Comma-separated project names, paths or URLs',
				displayOptions: { show: { source: ['activity', 'pipelines'] } },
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
				displayName: 'Branch',
				name: 'ref',
				type: 'string',
				default: '',
				placeholder: 'main',
				description: 'Only pipelines of this branch. Leave empty for every branch.',
				displayOptions: { show: { source: ['pipelines'] } },
			},
			{
				displayName: 'Ignore My Own Activity',
				name: 'ignoreMine',
				type: 'boolean',
				default: true,
				description: 'Whether to skip what you did yourself (your pushes, your comments, your pipelines)',
				displayOptions: { show: { source: ['activity', 'pipelines'] } },
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const source = this.getNodeParameter('source') as string;
		const state = this.getWorkflowStaticData('node') as IDataObject;
		const manual = this.getMode() === 'manual';
		// The first real poll only records where we are, so activation does not replay history.
		const firstRun = !state.initialised;
		const credentials = await this.getCredentials(CREDENTIAL);
		const server = String(credentials.server || 'https://gitlab.com').trim().replace(/\/+$/, '');
		const out: IDataObject[] = [];
		let me: string | undefined;
		const myName = async () => (me ??= ((await gitlabRequest.call(this, 'GET', '/user')) as IDataObject).username as string);

		if (source === 'todos') {
			const todos = (await gitlabRequest.call(this, 'GET', '/todos', { state: 'pending', per_page: 50 })) as any[];
			const last = Number(state.lastTodo ?? 0);
			const fresh = manual ? todos.slice(0, 5) : todos.filter((t) => t.id > last);
			state.lastTodo = Math.max(last, ...todos.map((t) => t.id));
			out.push(...fresh.reverse().map((t) => ({ source: 'todo', ...simplifyTodo(t) })));
		} else {
			const projects = await resolveProjects.call(this);
			const ignoreMine = this.getNodeParameter('ignoreMine', true) as boolean;
			const lastIds = (state.lastIds ?? {}) as IDataObject;

			for (const project of projects) {
				const last = Number(lastIds[project.path] ?? 0);
				let items: Array<{ id: number; json: IDataObject }>;
				let newest = last;

				if (source === 'activity') {
					const kinds = this.getNodeParameter('kinds', ALL_KINDS) as string[];
					// "after" is a date (exclusive); two days back covers polls across midnight.
					const after = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
					const events = (await gitlabRequest.call(this, 'GET', `/projects/${project.id}/events`, { after, per_page: 100, sort: 'desc' })) as any[];
					newest = Math.max(last, ...events.map((e) => Number(e.id)));
					items = events
						.map((e) => ({ id: Number(e.id), json: simplifyEvent(e, project, server) }))
						.filter((x) => kinds.includes(x.json.kind as string));
				} else {
					const statuses = this.getNodeParameter('statuses', ['failed']) as string[];
					const ref = this.getNodeParameter('ref', '') as string;
					const pipelines = (await gitlabRequest.call(this, 'GET', `/projects/${project.id}/pipelines`, {
						ref,
						per_page: 50,
						order_by: 'id',
						sort: 'desc',
						updated_after: new Date(Date.now() - 2 * 86400000).toISOString(),
					})) as any[];
					// A pipeline is reported once, when it reaches a final status we watch.
					const seen = new Set(((state.seenPipelines ?? {}) as IDataObject)[project.path] as number[] | undefined);
					items = pipelines
						.filter((p) => statuses.includes(p.status) && !seen.has(p.id))
						.map((p) => ({ id: Number(p.id), json: { source: 'pipeline', ...simplifyPipeline(p, project.path) } }));
					const keep = [...seen, ...items.map((x) => x.id)].slice(-200);
					state.seenPipelines = { ...((state.seenPipelines ?? {}) as IDataObject), [project.path]: keep };
				}

				if (ignoreMine && items.length) {
					const mine = await myName();
					items = items.filter((x) => (x.json.author ?? x.json.user) !== mine);
				}

				if (source === 'activity') {
					lastIds[project.path] = newest;
					items = manual ? items.slice(0, 5) : items.filter((x) => x.id > last);
				} else if (manual) {
					items = items.slice(0, 5);
				}
				out.push(...items.reverse().map((x) => x.json));
			}
			state.lastIds = lastIds;
		}

		if (manual) return out.length ? [this.helpers.returnJsonArray(out)] : [this.helpers.returnJsonArray([{ message: 'No matching activity in the last two days' }])];
		state.initialised = true;
		if (firstRun || !out.length) return null;
		return [this.helpers.returnJsonArray(out)];
	}
}

async function resolveProjects(this: IPollFunctions): Promise<ProjectRef[]> {
	const names = String(this.getNodeParameter('projects', '') as string)
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	if (!names.length) throw new NodeOperationError(this.getNode(), 'Add at least one project to watch');
	const cache = new Map<string, ProjectRef>();
	const refs: ProjectRef[] = [];
	for (const name of names) {
		const ref = await resolveProject.call(this, name, 0, cache);
		if (!refs.some((r) => r.path === ref.path)) refs.push(ref);
	}
	return refs;
}
