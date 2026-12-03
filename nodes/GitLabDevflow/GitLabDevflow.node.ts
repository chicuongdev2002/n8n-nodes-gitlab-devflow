import {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	JsonObject,
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';
import {
	gitlabRequest,
	logTail,
	ProjectRef,
	projectId,
	listProjects,
	resolveProject,
	splitList,
	simplifyIssue,
	simplifyJob,
	simplifyMergeRequest,
	simplifyPipeline,
	simplifyTodo,
} from './GenericFunctions';

const show = (resource: string[], operation?: string[]) => ({
	show: operation ? { resource, operation } : { resource },
});

const projectField = (resource: string, operation: string[], required: boolean): INodeProperties => ({
	displayName: 'Project',
	name: 'project',
	type: 'string',
	required,
	default: '',
	placeholder: 'group/project',
	description: required
		? 'Project path (group/project), project URL or numeric ID'
		: 'Project path (group/project), project URL or numeric ID. Leave empty to search every project you can access.',
	displayOptions: show([resource], operation),
});

const limitField = (resource: string, operation: string[]): INodeProperties => ({
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	typeOptions: { minValue: 1, maxValue: 100 },
	default: 50,
	description: 'Max number of results to return',
	displayOptions: show([resource], operation),
});

const simplifyField = (resource: string, operation: string[]): INodeProperties => ({
	displayName: 'Simplify',
	name: 'simplify',
	type: 'boolean',
	default: true,
	description:
		'Whether to return only the useful fields (title, status, people, links) instead of the full GitLab object. Recommended for AI agents.',
	displayOptions: show([resource], operation),
});

export class GitLabDevflow implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'GitLab DevFlow',
		name: 'gitLabDevflow',
		icon: { light: 'file:gitlab.svg', dark: 'file:gitlab.svg' },
		group: ['input'],
		version: 1,
		usableAsTool: true,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Read merge requests, pipelines, failed job logs, to-dos and issues from GitLab',
		defaults: { name: 'GitLab DevFlow' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'gitLabDevflowApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Issue', value: 'issue' },
					{ name: 'Merge Request', value: 'mergeRequest' },
					{ name: 'My Work', value: 'myWork' },
					{ name: 'Pipeline', value: 'pipeline' },
					{ name: 'To-Do', value: 'todo' },
				],
				default: 'myWork',
			},

			// ------------------------------------------------------------ My Work
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show(['myWork']),
				options: [
					{
						name: 'Get Summary',
						value: 'getSummary',
						description: 'Pending to-dos, review requests, your open merge requests, assigned issues and recent failed pipelines in one call',
						action: 'Get my work summary',
					},
				],
				default: 'getSummary',
			},
			{
				displayName: 'Sections',
				name: 'sections',
				type: 'multiOptions',
				options: [
					{ name: 'Assigned Issues', value: 'assignedIssues' },
					{ name: 'Failed Pipelines', value: 'failedPipelines' },
					{ name: 'My Merge Requests', value: 'myMergeRequests' },
					{ name: 'Review Requests', value: 'reviewRequests' },
					{ name: 'To-Dos', value: 'todos' },
				],
				default: ['todos', 'reviewRequests', 'myMergeRequests', 'assignedIssues', 'failedPipelines'],
				displayOptions: show(['myWork'], ['getSummary']),
			},
			{
				displayName: 'Projects',
				name: 'projects',
				type: 'string',
				default: '',
				placeholder: 'shop-api, team/web',
				description:
					'Comma-separated project names, paths or URLs. Every section then only shows these projects. Leave empty for all your projects (failed pipelines then come from the 20 most recently active ones).',
				displayOptions: show(['myWork'], ['getSummary']),
			},
			{
				displayName: 'Failed Pipelines Since (Days)',
				name: 'sinceDays',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 90 },
				default: 3,
				displayOptions: show(['myWork'], ['getSummary']),
			},
			{
				displayName: 'Only My Pipelines',
				name: 'onlyMine',
				type: 'boolean',
				default: false,
				description: 'Whether to include only failed pipelines triggered by you',
				displayOptions: show(['myWork'], ['getSummary']),
			},
			{
				displayName: 'Max Items per Section',
				name: 'perSection',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 100 },
				default: 10,
				displayOptions: show(['myWork'], ['getSummary']),
			},

			// ------------------------------------------------------------ Merge Request
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show(['mergeRequest']),
				options: [
					{ name: 'Get', value: 'get', description: 'Get one merge request', action: 'Get a merge request' },
					{
						name: 'Get Changes',
						value: 'getChanges',
						description: 'List the files changed by a merge request, with a short diff',
						action: 'Get merge request changes',
					},
					{ name: 'Get Many', value: 'getMany', description: 'List merge requests', action: 'Get many merge requests' },
				],
				default: 'getMany',
			},
			{
				displayName: 'Role',
				name: 'role',
				type: 'options',
				options: [
					{ name: 'Any', value: 'any', description: 'Every merge request you can see' },
					{ name: 'Assigned to Me', value: 'assignee' },
					{ name: 'Authored by Me', value: 'author' },
					{ name: 'Review Requested From Me', value: 'reviewer' },
				],
				default: 'reviewer',
				displayOptions: show(['mergeRequest'], ['getMany']),
			},
			{
				displayName: 'State',
				name: 'state',
				type: 'options',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Closed', value: 'closed' },
					{ name: 'Merged', value: 'merged' },
					{ name: 'Opened', value: 'opened' },
				],
				default: 'opened',
				displayOptions: show(['mergeRequest'], ['getMany']),
			},
			projectField('mergeRequest', ['getMany'], false),
			projectField('mergeRequest', ['get', 'getChanges'], true),
			{
				displayName: 'Merge Request IID',
				name: 'iid',
				type: 'number',
				required: true,
				default: 0,
				description: 'The number shown after "!" in GitLab',
				displayOptions: show(['mergeRequest'], ['get', 'getChanges']),
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				description: 'Text to search in title and description',
				displayOptions: show(['mergeRequest'], ['getMany']),
			},
			{
				displayName: 'Max Diff Lines per File',
				name: 'diffLines',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 500 },
				default: 40,
				description: 'Lines of diff kept for each file. 0 lists only the file names.',
				displayOptions: show(['mergeRequest'], ['getChanges']),
			},
			limitField('mergeRequest', ['getMany', 'getChanges']),
			simplifyField('mergeRequest', ['getMany', 'get']),

			// ------------------------------------------------------------ Pipeline
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show(['pipeline']),
				options: [
					{ name: 'Get', value: 'get', description: 'Get one pipeline', action: 'Get a pipeline' },
					{
						name: 'Get Failed Jobs',
						value: 'getFailedJobs',
						description: 'List the failed jobs of a pipeline, with the end of each job log',
						action: 'Get failed jobs of a pipeline',
					},
					{ name: 'Get Many', value: 'getMany', description: 'List pipelines of a project', action: 'Get many pipelines' },
				],
				default: 'getMany',
			},
			projectField('pipeline', ['getMany', 'get', 'getFailedJobs'], true),
			{
				displayName: 'Pipeline ID',
				name: 'pipelineId',
				type: 'string',
				required: true,
				default: '',
				description: 'Pipeline ID, or "latest" for the most recent pipeline (of Branch, if set)',
				displayOptions: show(['pipeline'], ['get', 'getFailedJobs']),
			},
			{
				displayName: 'Branch or Tag',
				name: 'ref',
				type: 'string',
				default: '',
				placeholder: 'main',
				displayOptions: show(['pipeline'], ['getMany', 'get', 'getFailedJobs']),
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				options: [
					{ name: 'Any', value: '' },
					{ name: 'Canceled', value: 'canceled' },
					{ name: 'Failed', value: 'failed' },
					{ name: 'Running', value: 'running' },
					{ name: 'Success', value: 'success' },
				],
				default: '',
				displayOptions: show(['pipeline'], ['getMany']),
			},
			{
				displayName: 'Log Lines',
				name: 'logLines',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 500 },
				default: 40,
				description: 'Lines kept from the end of each failed job log. 0 skips the logs.',
				displayOptions: show(['pipeline'], ['getFailedJobs']),
			},
			limitField('pipeline', ['getMany']),
			simplifyField('pipeline', ['getMany', 'get']),

			// ------------------------------------------------------------ To-Do
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show(['todo']),
				options: [
					{ name: 'Get Many', value: 'getMany', description: 'List your to-dos', action: 'Get many to dos' },
				],
				default: 'getMany',
			},
			{
				displayName: 'State',
				name: 'state',
				type: 'options',
				options: [
					{ name: 'Done', value: 'done' },
					{ name: 'Pending', value: 'pending' },
				],
				default: 'pending',
				displayOptions: show(['todo'], ['getMany']),
			},
			{
				displayName: 'Projects',
				name: 'projects',
				type: 'string',
				default: '',
				placeholder: 'shop-api, team/web',
				description: 'Comma-separated project names, paths or URLs. Leave empty for to-dos from every project.',
				displayOptions: show(['todo'], ['getMany']),
			},
			limitField('todo', ['getMany']),
			simplifyField('todo', ['getMany']),

			// ------------------------------------------------------------ Issue
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: show(['issue']),
				options: [
					{ name: 'Get Many', value: 'getMany', description: 'List issues', action: 'Get many issues' },
				],
				default: 'getMany',
			},
			{
				displayName: 'Role',
				name: 'role',
				type: 'options',
				options: [
					{ name: 'Any', value: 'any' },
					{ name: 'Assigned to Me', value: 'assignee' },
					{ name: 'Created by Me', value: 'author' },
				],
				default: 'assignee',
				displayOptions: show(['issue'], ['getMany']),
			},
			{
				displayName: 'State',
				name: 'state',
				type: 'options',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Closed', value: 'closed' },
					{ name: 'Opened', value: 'opened' },
				],
				default: 'opened',
				displayOptions: show(['issue'], ['getMany']),
			},
			projectField('issue', ['getMany'], false),
			{
				displayName: 'Labels',
				name: 'labels',
				type: 'string',
				default: '',
				placeholder: 'bug,urgent',
				description: 'Comma-separated labels the issues must have',
				displayOptions: show(['issue'], ['getMany']),
			},
			limitField('issue', ['getMany']),
			simplifyField('issue', ['getMany']),
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		let me: IDataObject | undefined;
		const currentUser = async (i: number) => {
			if (!me) me = (await gitlabRequest.call(this, 'GET', '/user', {}, { itemIndex: i })) as IDataObject;
			return me;
		};

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const param = <T>(name: string, fallback?: T) => this.getNodeParameter(name, i, fallback) as T;
				let result: IDataObject | IDataObject[];

				if (resource === 'myWork' && operation === 'getSummary') {
					result = await myWorkSummary.call(this, i, await currentUser(i));
				} else if (resource === 'mergeRequest') {
					result = await mergeRequests.call(this, i, operation, param, currentUser);
				} else if (resource === 'pipeline') {
					result = await pipelines.call(this, i, operation, param);
				} else if (resource === 'todo' && operation === 'getMany') {
					const only = await onlyProjects.call(this, param('projects', ''), i);
					let todos = (await gitlabRequest.call(this, 'GET', '/todos', { state: param('state', 'pending'), per_page: only ? 100 : param('limit', 50) }, { itemIndex: i })) as any[];
					if (only) todos = todos.filter((t) => only.has(t.project?.path_with_namespace)).slice(0, param('limit', 50));
					result = param('simplify', true) ? todos.map(simplifyTodo) : todos;
				} else if (resource === 'issue' && operation === 'getMany') {
					result = await issues.call(this, i, param, currentUser);
				} else {
					throw new NodeOperationError(this.getNode(), `Unsupported operation: ${resource} / ${operation}`, { itemIndex: i });
				}

				const list = Array.isArray(result) ? result : [result];
				returnData.push(...list.map((json) => ({ json, pairedItem: { item: i } })));
			} catch (error) {
				const nodeError =
					error instanceof NodeApiError || error instanceof NodeOperationError
						? error
						: new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
				if (this.continueOnFail()) {
					returnData.push({ json: { error: nodeError.message }, pairedItem: { item: i } });
					continue;
				}
				throw nodeError;
			}
		}
		return [returnData];
	}
}

type Param = <T>(name: string, fallback?: T) => T;

// One lookup per project per execution, even when several items or sections use it.
const projectCaches = new WeakMap<object, Map<string, ProjectRef>>();
function project(this: IExecuteFunctions, value: unknown, i: number): Promise<ProjectRef> {
	let cache = projectCaches.get(this);
	if (!cache) projectCaches.set(this, (cache = new Map()));
	return resolveProject.call(this, value, i, cache);
}

function projectCache(this: IExecuteFunctions): Map<string, ProjectRef> {
	let cache = projectCaches.get(this);
	if (!cache) projectCaches.set(this, (cache = new Map()));
	return cache;
}

/** Set of project paths from a comma-separated list, or undefined when the list is empty (= all). */
async function onlyProjects(this: IExecuteFunctions, names: string, i: number): Promise<Set<string> | undefined> {
	if (!splitList(names).length) return undefined;
	const refs = await listProjects.call(this, names, i, projectCache.call(this), new Date(0));
	return new Set(refs.map((r) => r.path));
}

async function mergeRequests(
	this: IExecuteFunctions,
	i: number,
	operation: string,
	param: Param,
	currentUser: (i: number) => Promise<IDataObject>,
): Promise<IDataObject | IDataObject[]> {
	const simplify = param('simplify', true);
	if (operation === 'getMany') {
		const projectInput = param<string>('project', '');
		const role = param<string>('role', 'reviewer');
		const qs: IDataObject = { state: param('state', 'opened'), per_page: param('limit', 50), search: param('search', ''), order_by: 'updated_at' };
		if (role !== 'any') qs[`${role}_username`] = (await currentUser(i)).username;
		// The instance-wide endpoint defaults to scope=created_by_me; widen it so the role filter decides.
		if (!projectInput) qs.scope = 'all';
		const path = projectInput ? `/projects/${(await project.call(this, projectInput, i)).id}/merge_requests` : '/merge_requests';
		const list = (await gitlabRequest.call(this, 'GET', path, qs, { itemIndex: i })) as any[];
		return simplify ? list.map(simplifyMergeRequest) : list;
	}

	const base = `/projects/${(await project.call(this, param('project'), i)).id}/merge_requests/${param<number>('iid')}`;
	if (operation === 'get') {
		const mr = await gitlabRequest.call(this, 'GET', base, {}, { itemIndex: i });
		return simplify ? simplifyMergeRequest(mr) : mr;
	}
	if (operation === 'getChanges') {
		const maxLines = param<number>('diffLines', 40);
		const diffs = (await gitlabRequest.call(this, 'GET', `${base}/diffs`, { per_page: param('limit', 50) }, { itemIndex: i })) as any[];
		return diffs.map((d) => {
			const lines = String(d.diff ?? '').split('\n');
			const change = d.new_file ? 'added' : d.deleted_file ? 'deleted' : d.renamed_file ? 'renamed' : 'modified';
			return {
				file: d.new_path,
				old_file: d.renamed_file ? d.old_path : undefined,
				change,
				added: lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length,
				removed: lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).length,
				diff: maxLines > 0 ? lines.slice(0, maxLines).join('\n') + (lines.length > maxLines ? `\n… ${lines.length - maxLines} more lines` : '') : undefined,
			};
		});
	}
	throw new NodeOperationError(this.getNode(), `Unsupported operation: mergeRequest / ${operation}`, { itemIndex: i });
}

async function resolvePipeline(this: IExecuteFunctions, i: number, project: string, idOrLatest: string, ref: string) {
	if (String(idOrLatest).trim().toLowerCase() === 'latest') {
		return gitlabRequest.call(this, 'GET', `/projects/${project}/pipelines/latest`, { ref }, { itemIndex: i });
	}
	return gitlabRequest.call(this, 'GET', `/projects/${project}/pipelines/${encodeURIComponent(String(idOrLatest).trim())}`, {}, { itemIndex: i });
}

async function pipelines(this: IExecuteFunctions, i: number, operation: string, param: Param): Promise<IDataObject | IDataObject[]> {
	const ref = await project.call(this, param<string>('project'), i);
	const projectPath = ref.id;
	const name = ref.path;
	const simplify = param('simplify', true);

	if (operation === 'getMany') {
		const list = (await gitlabRequest.call(
			this,
			'GET',
			`/projects/${projectPath}/pipelines`,
			{ ref: param('ref', ''), status: param('status', ''), per_page: param('limit', 50), order_by: 'id', sort: 'desc' },
			{ itemIndex: i },
		)) as any[];
		return simplify ? list.map((p) => simplifyPipeline(p, name)) : list;
	}

	const pipeline = await resolvePipeline.call(this, i, projectPath, param('pipelineId'), param('ref', ''));
	if (operation === 'get') return simplify ? simplifyPipeline(pipeline, name) : pipeline;

	if (operation === 'getFailedJobs') {
		const logLines = param<number>('logLines', 40);
		const jobs = (await gitlabRequest.call(this, 'GET', `/projects/${projectPath}/pipelines/${pipeline.id}/jobs`, { scope: 'failed', per_page: 100 }, { itemIndex: i })) as any[];
		if (!jobs.length) return [{ pipeline: simplifyPipeline(pipeline, name), message: 'No failed jobs in this pipeline' }];
		const out: IDataObject[] = [];
		for (const job of jobs) {
			const item: IDataObject = { pipeline_id: pipeline.id, project: name, ref: pipeline.ref, ...simplifyJob(job) };
			if (logLines > 0) {
				const log = await gitlabRequest.call(this, 'GET', `/projects/${projectPath}/jobs/${job.id}/trace`, {}, { text: true, itemIndex: i });
				item.log_tail = logTail(log, logLines);
			}
			out.push(item);
		}
		return out;
	}
	throw new NodeOperationError(this.getNode(), `Unsupported operation: pipeline / ${operation}`, { itemIndex: i });
}

async function issues(this: IExecuteFunctions, i: number, param: Param, currentUser: (i: number) => Promise<IDataObject>): Promise<IDataObject[]> {
	const projectInput = param<string>('project', '');
	const role = param<string>('role', 'assignee');
	const qs: IDataObject = { state: param('state', 'opened'), labels: param('labels', ''), per_page: param('limit', 50), order_by: 'updated_at' };
	if (role !== 'any') qs[`${role}_username`] = (await currentUser(i)).username;
	if (!projectInput) qs.scope = 'all';
	const path = projectInput ? `/projects/${(await project.call(this, projectInput, i)).id}/issues` : '/issues';
	const list = (await gitlabRequest.call(this, 'GET', path, qs, { itemIndex: i })) as any[];
	return param('simplify', true) ? list.map(simplifyIssue) : list;
}

async function myWorkSummary(this: IExecuteFunctions, i: number, me: IDataObject): Promise<IDataObject> {
	const sections = this.getNodeParameter('sections', i, []) as string[];
	const limit = this.getNodeParameter('perSection', i, 10) as number;
	const username = me.username as string;
	const out: IDataObject = { user: username, generated_at: new Date().toISOString() };
	const projectsParam = this.getNodeParameter('projects', i, '') as string;
	const only = await onlyProjects.call(this, projectsParam, i);
	const projectOf = (x: any) => x.project?.path_with_namespace ?? String(x.references?.full ?? '').replace(/[!#]\d+$/, '');
	// With a project filter, fetch more and filter here: GitLab has no multi-project filter for these lists.
	const get = async (path: string, qs: IDataObject) => {
		const list = (await gitlabRequest.call(this, 'GET', path, { per_page: only ? 100 : limit, ...qs }, { itemIndex: i })) as any[];
		return only ? list.filter((x) => only.has(projectOf(x))).slice(0, limit) : list;
	};

	const jobs: Array<Promise<void>> = [];
	if (sections.includes('todos')) jobs.push(get('/todos', { state: 'pending' }).then((r) => void (out.todos = r.map(simplifyTodo))));
	if (sections.includes('reviewRequests'))
		jobs.push(get('/merge_requests', { scope: 'all', state: 'opened', reviewer_username: username, order_by: 'updated_at' }).then((r) => void (out.review_requests = r.map(simplifyMergeRequest))));
	if (sections.includes('myMergeRequests'))
		jobs.push(get('/merge_requests', { scope: 'all', state: 'opened', author_username: username, order_by: 'updated_at' }).then((r) => void (out.my_merge_requests = r.map(simplifyMergeRequest))));
	if (sections.includes('assignedIssues'))
		jobs.push(get('/issues', { scope: 'all', state: 'opened', assignee_username: username, order_by: 'updated_at' }).then((r) => void (out.assigned_issues = r.map(simplifyIssue))));
	await Promise.all(jobs);

	if (sections.includes('failedPipelines')) {
		const sinceDate = new Date(Date.now() - (this.getNodeParameter('sinceDays', i, 3) as number) * 86400000);
		const onlyMine = this.getNodeParameter('onlyMine', i, false) as boolean;
		// Named projects, or the 20 most recently active ones when the field is empty.
		const projects = await listProjects.call(this, projectsParam, i, projectCache.call(this), sinceDate, 20);
		const failed: IDataObject[] = [];
		for (const ref of projects) {
			const list = (await gitlabRequest.call(
				this,
				'GET',
				`/projects/${ref.id}/pipelines`,
				{ per_page: limit, status: 'failed', updated_after: sinceDate.toISOString(), username: onlyMine ? username : '', order_by: 'id', sort: 'desc' },
				{ itemIndex: i },
			)) as any[];
			failed.push(...list.map((x) => simplifyPipeline(x, ref.path)));
		}
		out.failed_pipelines = failed;
	}

	out.counts = {
		todos: (out.todos as unknown[] | undefined)?.length,
		review_requests: (out.review_requests as unknown[] | undefined)?.length,
		my_merge_requests: (out.my_merge_requests as unknown[] | undefined)?.length,
		assigned_issues: (out.assigned_issues as unknown[] | undefined)?.length,
		failed_pipelines: (out.failed_pipelines as unknown[] | undefined)?.length,
	};
	return out;
}
