import {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	JsonObject,
	NodeApiError,
} from 'n8n-workflow';

export const CREDENTIAL = 'gitLabDevflowApi';

/** Base URL of the GitLab REST API for the configured instance. */
export async function apiBase(this: IExecuteFunctions): Promise<string> {
	const credentials = await this.getCredentials(CREDENTIAL);
	const server = String(credentials.server || 'https://gitlab.com').trim().replace(/\/+$/, '');
	return `${server}/api/v4`;
}

/**
 * Calls the GitLab API. `text: true` returns the raw body (job logs are plain text).
 * Query values that are empty strings or undefined are dropped.
 */
export async function gitlabRequest(
	this: IExecuteFunctions,
	method: IHttpRequestMethods,
	path: string,
	qs: IDataObject = {},
	options: { text?: boolean; itemIndex?: number } = {},
): Promise<any> {
	const query: IDataObject = {};
	for (const [k, v] of Object.entries(qs)) {
		if (v !== undefined && v !== null && v !== '') query[k] = v;
	}
	const request: IHttpRequestOptions = {
		method,
		url: `${await apiBase.call(this)}${path}`,
		qs: query,
		json: !options.text,
	};
	if (options.text) request.encoding = 'text';
	try {
		return await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL, request);
	} catch (error) {
		throw new NodeApiError(this.getNode(), error as JsonObject, {
			itemIndex: options.itemIndex,
			message: `GitLab API error on ${method} ${path}`,
		});
	}
}

/** Accepts "group/project", "group/sub/project", a full project URL, or a numeric ID. */
export function projectId(value: unknown): string {
	let v = String(value ?? '').trim();
	const url = v.match(/^https?:\/\/[^/]+\/(.+?)(?:\/-\/.*)?\/?$/);
	if (url) v = url[1];
	v = v.replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
	return encodeURIComponent(v);
}

const user = (u: any) => (u ? u.username : undefined);
const users = (list: any) => (Array.isArray(list) ? list.map(user) : []);
/** "group/project!12" or "group/project#7" -> "group/project". */
const projectOf = (o: any): string | undefined =>
	o?.references?.full?.replace(/[!#]\d+$/, '') ??
	o?.web_url?.match(/^https?:\/\/[^/]+\/(.+?)\/-\//)?.[1];

export function simplifyMergeRequest(mr: any): IDataObject {
	return {
		iid: mr.iid,
		project: projectOf(mr),
		title: mr.title,
		state: mr.state,
		draft: mr.draft ?? mr.work_in_progress ?? false,
		author: user(mr.author),
		assignees: users(mr.assignees),
		reviewers: users(mr.reviewers),
		source_branch: mr.source_branch,
		target_branch: mr.target_branch,
		merge_status: mr.detailed_merge_status ?? mr.merge_status,
		has_conflicts: mr.has_conflicts,
		comments: mr.user_notes_count,
		pipeline_status: mr.head_pipeline?.status ?? mr.pipeline?.status,
		created_at: mr.created_at,
		updated_at: mr.updated_at,
		web_url: mr.web_url,
	};
}

export function simplifyPipeline(p: any, project?: string): IDataObject {
	return {
		id: p.id,
		project: project ?? projectOf(p),
		status: p.status,
		ref: p.ref,
		sha: typeof p.sha === 'string' ? p.sha.slice(0, 8) : p.sha,
		source: p.source,
		user: user(p.user),
		duration: p.duration,
		created_at: p.created_at,
		updated_at: p.updated_at,
		web_url: p.web_url,
	};
}

export function simplifyJob(j: any): IDataObject {
	return {
		id: j.id,
		name: j.name,
		stage: j.stage,
		status: j.status,
		failure_reason: j.failure_reason,
		allow_failure: j.allow_failure,
		duration: j.duration,
		web_url: j.web_url,
	};
}

export function simplifyTodo(t: any): IDataObject {
	const body = String(t.body ?? '');
	return {
		id: t.id,
		action: t.action_name,
		type: t.target_type,
		title: t.target?.title,
		project: t.project?.path_with_namespace,
		author: user(t.author),
		body: body.length > 300 ? body.slice(0, 299) + '…' : body,
		state: t.state,
		created_at: t.created_at,
		target_url: t.target_url,
	};
}

export function simplifyIssue(i: any): IDataObject {
	return {
		iid: i.iid,
		project: projectOf(i),
		title: i.title,
		state: i.state,
		labels: i.labels,
		author: user(i.author),
		assignees: users(i.assignees),
		milestone: i.milestone?.title,
		due_date: i.due_date,
		comments: i.user_notes_count,
		updated_at: i.updated_at,
		web_url: i.web_url,
	};
}

/** Last `lines` lines of a job log, without ANSI colours and GitLab section markers. */
export function logTail(log: unknown, lines: number): string {
	const clean = String(log ?? '')
		.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
		// "section_start:<ts>:<name>[opts]\r" may be followed by text on the same line.
		.replace(/section_(start|end):\d+:[^\r\n]*\r?/g, '')
		.replace(/\r/g, '')
		.split('\n')
		.filter((l) => l.trim() !== '');
	return clean.slice(-Math.max(1, lines)).join('\n');
}
