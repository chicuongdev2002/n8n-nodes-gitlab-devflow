const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { GitLabDevflowTrigger } = require('../dist/nodes/GitLabDevflow/GitLabDevflowTrigger.node.js');
const { activityKind, simplifyEvent } = require('../dist/nodes/GitLabDevflow/ActivityFunctions.js');

const API = 'https://gitlab.example.com/api/v4';
const ME = { username: 'cuong' };
const PROJECT = { path_with_namespace: 'acme/shop-api', web_url: 'https://gitlab.example.com/acme/shop-api' };

/** One poll. `state` persists between calls like n8n's workflow static data. */
async function poll({ params, routes, state, mode = 'trigger' }) {
	const requests = [];
	const ctx = {
		getNodeParameter: (name, fallback) => (name in params ? params[name] : fallback),
		getWorkflowStaticData: () => state,
		getMode: () => mode,
		getNode: () => ({ name: 'GitLab DevFlow Trigger' }),
		getCredentials: async () => ({ server: 'https://gitlab.example.com', accessToken: 'x' }),
		helpers: {
			returnJsonArray: (d) => (Array.isArray(d) ? d : [d]).map((json) => ({ json })),
			httpRequestWithAuthentication: async (_c, o) => {
				const path = o.url.replace(API, '');
				requests.push({ path, qs: o.qs });
				const r = routes[`${o.method} ${path}`];
				if (r === undefined) {
					const e = new Error(`404 ${path}`);
					e.httpCode = '404';
					throw e;
				}
				return typeof r === 'function' ? r() : structuredClone(r);
			},
		},
	};
	const res = await new GitLabDevflowTrigger().poll.call(ctx);
	return { items: res ? res[0].map((i) => i.json) : null, requests };
}

const ev = (id, over) => ({ id, author: { username: 'an', name: 'An' }, created_at: '2026-12-03T06:00:00Z', ...over });
const push = (id, author = 'an') => ev(id, { action_name: 'pushed to', author: { username: author }, push_data: { action: 'pushed', ref_type: 'branch', ref: 'main', commit_count: 2, commit_from: 'aaa', commit_to: 'bbb', commit_title: 'fix login' } });
const mrOpened = (id) => ev(id, { action_name: 'opened', target_type: 'MergeRequest', target_iid: 12, target_title: 'Add OTP' });
const comment = (id) => ev(id, { action_name: 'commented on', target_type: 'DiffNote', target_title: 'Add OTP', note: { id: 77, body: 'Please rename this', noteable_type: 'MergeRequest', noteable_iid: 12 } });

describe('activity kinds', () => {
	const cases = [
		[push(1), 'push'],
		[ev(2, { action_name: 'pushed new', push_data: { action: 'created', ref_type: 'branch', ref: 'feat/otp', commit_count: 1 } }), 'ref_created'],
		[ev(3, { action_name: 'deleted', push_data: { action: 'removed', ref_type: 'branch', ref: 'old' } }), 'ref_deleted'],
		[mrOpened(4), 'mr_opened'],
		[ev(5, { action_name: 'accepted', target_type: 'MergeRequest' }), 'mr_merged'],
		[ev(6, { action_name: 'approved', target_type: 'MergeRequest' }), 'mr_approved'],
		[ev(7, { action_name: 'closed', target_type: 'MergeRequest' }), 'mr_closed'],
		[ev(8, { action_name: 'updated', target_type: 'MergeRequest' }), 'mr_updated'],
		[comment(9), 'comment'],
		[ev(10, { action_name: 'opened', target_type: 'Issue' }), 'issue_opened'],
		[ev(11, { action_name: 'closed', target_type: 'Issue' }), 'issue_closed'],
		[ev(12, { action_name: 'joined' }), 'member'],
	];
	for (const [e, kind] of cases) it(`${e.action_name} ${e.target_type ?? ''} -> ${kind}`, () => assert.equal(activityKind(e), kind));

	it('push links to the compare view, a comment links to the note on the MR', () => {
		const project = { path: 'acme/shop-api', web_url: 'https://g/acme/shop-api' };
		assert.equal(simplifyEvent(push(1), project, 'https://g').web_url, 'https://g/acme/shop-api/-/compare/aaa...bbb');
		const c = simplifyEvent(comment(9), project, 'https://g');
		assert.equal(c.web_url, 'https://g/acme/shop-api/-/merge_requests/12#note_77');
		assert.equal(c.comment, 'Please rename this');
		assert.equal(c.iid, 12);
		assert.equal(c.target_type, 'MergeRequest');
	});
});

describe('trigger: project activity', () => {
	const params = { source: 'activity', projects: 'shop-api', ignoreMine: true };
	const lookup = {
		'GET /projects/shop-api': () => {
			const e = new Error('404');
			e.httpCode = '404';
			throw e;
		},
		'GET /projects': [{ ...PROJECT, path: 'shop-api', name: 'shop-api' }],
		'GET /user': ME,
	};

	it('first poll records where it is and emits nothing; later polls emit only new activity, oldest first', async () => {
		const state = {};
		const first = await poll({ params, state, routes: { ...lookup, 'GET /projects/acme%2Fshop-api/events': [mrOpened(10), push(9)] } });
		assert.equal(first.items, null);
		assert.deepEqual(state.lastIds, { 'acme/shop-api': 10 });

		const second = await poll({
			params,
			state,
			routes: { ...lookup, 'GET /projects/acme%2Fshop-api/events': [comment(13), push(12, 'cuong'), push(11), mrOpened(10), push(9)] },
		});
		assert.deepEqual(second.items.map((x) => x.id), [11, 13], 'own push 12 skipped, old events skipped');
		assert.equal(second.items[0].kind, 'push');
		assert.equal(second.items[0].commit_title, 'fix login');
		assert.equal(second.items[1].kind, 'comment');
		assert.equal(state.lastIds['acme/shop-api'], 13);
		const ev = second.requests.find((r) => r.path.endsWith('/events'));
		assert.equal(ev.qs.sort, 'desc');
		assert.match(ev.qs.after, /^\d{4}-\d{2}-\d{2}$/);

		const third = await poll({ params, state, routes: { ...lookup, 'GET /projects/acme%2Fshop-api/events': [comment(13), push(11)] } });
		assert.equal(third.items, null, 'nothing new');
	});

	it('only the selected kinds', async () => {
		const state = { initialised: true, lastIds: { 'acme/shop-api': 1 } };
		const { items } = await poll({
			params: { ...params, kinds: ['mr_opened', 'mr_merged'] },
			state,
			routes: { ...lookup, 'GET /projects/acme%2Fshop-api/events': [comment(4), mrOpened(3), push(2)] },
		});
		assert.deepEqual(items.map((x) => x.kind), ['mr_opened']);
	});

	it('manual test shows the latest matching activity even on the first run', async () => {
		const { items } = await poll({ params, state: {}, mode: 'manual', routes: { ...lookup, 'GET /projects/acme%2Fshop-api/events': [mrOpened(10), push(9)] } });
		assert.deepEqual(items.map((x) => x.id), [9, 10]);
	});

	it('several projects, each with its own position', async () => {
		const state = { initialised: true, lastIds: { 'team/a': 5, 'team/b': 50 } };
		const { items } = await poll({
			params: { source: 'activity', projects: 'team/a, team/b', ignoreMine: false },
			state,
			routes: {
				'GET /projects/team%2Fa': { path_with_namespace: 'team/a' },
				'GET /projects/team%2Fb': { path_with_namespace: 'team/b' },
				'GET /projects/team%2Fa/events': [mrOpened(6)],
				'GET /projects/team%2Fb/events': [push(51), mrOpened(50)],
			},
		});
		assert.deepEqual(items.map((x) => `${x.project}:${x.id}`), ['team/a:6', 'team/b:51']);
		assert.deepEqual(state.lastIds, { 'team/a': 6, 'team/b': 51 });
	});
});

describe('trigger: to-dos and pipelines', () => {
	it('new to-dos only', async () => {
		const todo = (id) => ({ id, action_name: 'review_requested', target_type: 'MergeRequest', target: { title: 'Add OTP' }, project: { path_with_namespace: 'acme/shop-api' }, author: { username: 'an' } });
		const state = {};
		assert.equal((await poll({ params: { source: 'todos' }, state, routes: { 'GET /todos': [todo(2), todo(1)] } })).items, null);
		const { items } = await poll({ params: { source: 'todos' }, state, routes: { 'GET /todos': [todo(3), todo(2), todo(1)] } });
		assert.deepEqual(items.map((x) => x.id), [3]);
		assert.equal(items[0].action, 'review_requested');
	});

	it('a failed pipeline is reported once', async () => {
		const p = (id, status, user = 'an') => ({ id, status, ref: 'main', sha: 'abcdef123', user: { username: user }, web_url: `u${id}` });
		const params = { source: 'pipelines', projects: 'team/api', statuses: ['failed'], ignoreMine: true };
		const base = { 'GET /projects/team%2Fapi': { path_with_namespace: 'team/api' }, 'GET /user': ME };
		const state = {};
		assert.equal((await poll({ params, state, routes: { ...base, 'GET /projects/team%2Fapi/pipelines': [p(1, 'failed')] } })).items, null);
		const second = await poll({ params, state, routes: { ...base, 'GET /projects/team%2Fapi/pipelines': [p(4, 'failed', 'cuong'), p(3, 'running'), p(2, 'failed'), p(1, 'failed')] } });
		assert.deepEqual(second.items.map((x) => x.id), [2]);
		const third = await poll({ params, state, routes: { ...base, 'GET /projects/team%2Fapi/pipelines': [p(3, 'failed'), p(2, 'failed'), p(1, 'failed')] } });
		assert.deepEqual(third.items.map((x) => x.id), [3], 'pipeline 3 reported when it finished failing');
	});
});

describe('trigger: all projects and filters', () => {
	const at = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
	const member = (p) => ({ path_with_namespace: p, web_url: `https://gitlab.example.com/${p}` });

	it('empty Projects = every member project with recent activity; a newly active project only reports what happened after the last poll', async () => {
		const state = {};
		const params = { source: 'activity', projects: '', ignoreMine: false };
		const first = await poll({
			params,
			state,
			routes: { 'GET /projects': [member('team/a')], 'GET /projects/team%2Fa/events': [push(5)] },
		});
		assert.equal(first.items, null);
		const list = first.requests.find((r) => r.path === '/projects');
		assert.equal(list.qs.membership, true);
		assert.equal(list.qs.order_by, 'last_activity_at');
		assert.ok(list.qs.last_activity_after);

		state.lastPollAt = at(10); // pretend the previous poll was 10 minutes ago
		const second = await poll({
			params,
			state,
			routes: {
				'GET /projects': [member('team/b'), member('team/a')],
				'GET /projects/team%2Fa/events': [mrOpened(6), push(5)],
				// team/b was quiet before: its old event (2h ago) is skipped, the new one (1 min ago) is sent
				'GET /projects/team%2Fb/events': [{ ...comment(101), created_at: at(1) }, { ...push(100), created_at: at(120) }],
			},
		});
		assert.deepEqual(second.items.map((x) => `${x.project}:${x.id}`), ['team/b:101', 'team/a:6']);
	});

	it('Branches filters pushes and branch events, merge requests and comments always pass', async () => {
		const state = { initialised: true, lastIds: { 'team/a': 1 } };
		const devPush = { ...push(4), push_data: { ...push(4).push_data, ref: 'dev' } };
		const { items } = await poll({
			params: { source: 'activity', projects: 'team/a', branches: 'main, release', ignoreMine: false },
			state,
			routes: { 'GET /projects/team%2Fa': member('team/a'), 'GET /projects/team%2Fa/events': [devPush, push(3), mrOpened(2)] },
		});
		assert.deepEqual(items.map((x) => x.id), [2, 3]);
	});

	it('Ignore Users skips bots', async () => {
		const state = { initialised: true, lastIds: { 'team/a': 1 } };
		const { items } = await poll({
			params: { source: 'activity', projects: 'team/a', ignoreUsers: 'Renovate-Bot', ignoreMine: false },
			state,
			routes: { 'GET /projects/team%2Fa': member('team/a'), 'GET /projects/team%2Fa/events': [push(3, 'renovate-bot'), push(2)] },
		});
		assert.deepEqual(items.map((x) => x.id), [2]);
	});

	it('to-dos can be limited to projects and types', async () => {
		const todo = (id, project, action = 'review_requested') => ({ id, action_name: action, target: { title: 't' }, project: { path_with_namespace: project }, author: { username: 'an' } });
		const state = { initialised: true, lastTodo: 1 };
		const { items } = await poll({
			params: { source: 'todos', projects: 'team/a', todoActions: ['review_requested', 'mentioned'] },
			state,
			routes: {
				'GET /projects/team%2Fa': member('team/a'),
				'GET /todos': [todo(5, 'team/a', 'marked'), todo(4, 'team/b'), todo(3, 'team/a', 'mentioned'), todo(2, 'team/a')],
			},
		});
		assert.deepEqual(items.map((x) => x.id), [2, 3]);
		assert.equal(state.lastTodo, 5);
	});

	it('pipelines on several branches', async () => {
		const p = (id, ref) => ({ id, status: 'failed', ref, user: { username: 'an' }, updated_at: at(1) });
		const state = { initialised: true, seenPipelines: { 'team/a': [] } };
		const { items, requests } = await poll({
			params: { source: 'pipelines', projects: 'team/a', statuses: ['failed'], branches: 'main, release', ignoreMine: false },
			state,
			routes: { 'GET /projects/team%2Fa': member('team/a'), 'GET /projects/team%2Fa/pipelines': [p(3, 'dev'), p(2, 'release'), p(1, 'main')] },
		});
		assert.deepEqual(items.map((x) => x.id), [1, 2]);
		assert.equal(requests.find((r) => r.path.endsWith('/pipelines')).qs.ref, undefined, 'several branches: filtered here, not by GitLab');
	});
});
