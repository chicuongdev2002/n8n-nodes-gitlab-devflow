import { IDataObject } from 'n8n-workflow';

/** Kinds of project activity the trigger can filter on. */
export const ACTIVITY_KINDS = [
	{ name: 'Branch or Tag Created', value: 'ref_created' },
	{ name: 'Branch or Tag Deleted', value: 'ref_deleted' },
	{ name: 'Comment', value: 'comment' },
	{ name: 'Commits Pushed', value: 'push' },
	{ name: 'Issue Closed', value: 'issue_closed' },
	{ name: 'Issue Opened', value: 'issue_opened' },
	{ name: 'Member Joined or Left', value: 'member' },
	{ name: 'Merge Request Approved', value: 'mr_approved' },
	{ name: 'Merge Request Closed', value: 'mr_closed' },
	{ name: 'Merge Request Merged', value: 'mr_merged' },
	{ name: 'Merge Request Opened', value: 'mr_opened' },
	{ name: 'Merge Request Updated', value: 'mr_updated' },
	{ name: 'Other', value: 'other' },
];

const isMr = (t: unknown) => t === 'MergeRequest';
const isIssue = (t: unknown) => t === 'Issue' || t === 'WorkItem';

/** Maps a GitLab event (GET /projects/:id/events) to one of ACTIVITY_KINDS. */
export function activityKind(e: any): string {
	const action = String(e.action_name ?? '').toLowerCase();
	const push = e.push_data;
	if (push) {
		// "pushed to" = commits on an existing branch, "pushed new" = new branch or tag, "deleted" = removed.
		if (push.action === 'removed' || action === 'deleted') return 'ref_deleted';
		if (push.action === 'created' || action === 'pushed new') return 'ref_created';
		return 'push';
	}
	if (action.startsWith('commented')) return 'comment';
	if (isMr(e.target_type)) {
		if (action === 'opened') return 'mr_opened';
		if (action === 'accepted' || action === 'merged') return 'mr_merged';
		if (action === 'approved') return 'mr_approved';
		if (action === 'closed') return 'mr_closed';
		return 'mr_updated';
	}
	if (isIssue(e.target_type)) {
		if (action === 'opened') return 'issue_opened';
		if (action === 'closed') return 'issue_closed';
	}
	if (action === 'joined' || action === 'left') return 'member';
	return 'other';
}

/** Flattens an event into the fields a notification needs, with a link to what happened. */
export function simplifyEvent(e: any, project: { path: string; web_url?: string }, server: string): IDataObject {
	const web = project.web_url ?? `${server}/${project.path}`;
	const push = e.push_data;
	const note = e.note;
	const kind = activityKind(e);
	let iid = e.target_iid;
	let targetType = e.target_type;
	if (note) {
		iid = note.noteable_iid ?? iid;
		targetType = note.noteable_type ?? targetType;
	}

	let url = web;
	if (push) {
		if (kind === 'push' && push.commit_from && push.commit_to) url = `${web}/-/compare/${push.commit_from}...${push.commit_to}`;
		else if (push.commit_to) url = `${web}/-/commit/${push.commit_to}`;
		else if (push.ref && kind !== 'ref_deleted') url = `${web}/-/tree/${encodeURIComponent(push.ref)}`;
	} else if (isMr(targetType) && iid) {
		url = `${web}/-/merge_requests/${iid}${note?.id ? `#note_${note.id}` : ''}`;
	} else if (isIssue(targetType) && iid) {
		url = `${web}/-/issues/${iid}${note?.id ? `#note_${note.id}` : ''}`;
	}

	const body = String(note?.body ?? '').trim();
	return {
		source: 'activity',
		id: e.id,
		project: project.path,
		kind,
		action: e.action_name,
		author: e.author?.username ?? e.author_username,
		author_name: e.author?.name,
		target_type: targetType,
		iid,
		title: e.target_title ?? undefined,
		ref: push?.ref,
		ref_type: push?.ref_type,
		commit_count: push?.commit_count,
		commit_title: push?.commit_title ?? undefined,
		comment: body ? (body.length > 500 ? body.slice(0, 499) + '…' : body) : undefined,
		created_at: e.created_at,
		web_url: url,
	};
}
