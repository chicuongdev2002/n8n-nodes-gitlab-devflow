const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { NodeApiError, NodeHelpers } = require('n8n-workflow');
const { run, GitLabDevflow, ME, mr, pipeline } = require('./helpers');
const gf = require('../dist/nodes/GitLabDevflow/GenericFunctions.js');
const { GitLabDevflowApi } = require('../dist/credentials/GitLabDevflowApi.credentials.js');

describe('credential', () => {
	const c = new GitLabDevflowApi();
	it('sends the token in PRIVATE-TOKEN and tests GET /user', () => {
		assert.equal(c.authenticate.properties.headers['PRIVATE-TOKEN'], '={{$credentials.accessToken}}');
		assert.equal(c.test.request.url, '/user');
		assert.match(c.test.request.baseURL, /\/api\/v4$/);
	});
});

describe('helpers', () => {
	it('projectId accepts paths, URLs and IDs', () => {
		assert.equal(gf.projectId('team/api'), 'team%2Fapi');
		assert.equal(gf.projectId(' group/sub/api.git '), 'group%2Fsub%2Fapi');
		assert.equal(gf.projectId('https://gitlab.com/team/api/-/merge_requests/3'), 'team%2Fapi');
		assert.equal(gf.projectId('https://gitlab.com/team/api'), 'team%2Fapi');
		assert.equal(gf.projectId(42), '42');
	});

	it('logTail strips colours and section markers and keeps the last lines', () => {
		const log = [
			'\u001b[0KRunning with gitlab-runner',
			'section_start:1700000000:step_script\r\u001b[0K\u001b[0K\u001b[36;1mExecuting step\u001b[0;m',
			'$ npm test',
			'',
			'\u001b[31mFAIL\u001b[0m test/login.test.js',
			'  expected 200, got 500',
			'section_end:1700000001:step_script\r\u001b[0K',
			'\u001b[31;1mERROR: Job failed: exit code 1\u001b[0;m',
		].join('\n');
		assert.equal(gf.logTail(log, 3), 'FAIL test/login.test.js\n  expected 200, got 500\nERROR: Job failed: exit code 1');
		assert.ok(!gf.logTail(log, 100).includes('section_'));
		assert.ok(!gf.logTail(log, 100).includes('\u001b'));
	});

	it('simplifyMergeRequest keeps the useful fields only', () => {
		const s = gf.simplifyMergeRequest(mr());
		assert.deepEqual(s, {
			iid: 12,
			project: 'team/api',
			title: 'Add OTP login',
			state: 'opened',
			draft: false,
			author: 'an',
			assignees: ['an'],
			reviewers: ['cuong'],
			source_branch: 'otp',
			target_branch: 'main',
			merge_status: 'mergeable',
			has_conflicts: false,
			comments: 3,
			pipeline_status: 'success',
			created_at: '2026-12-01T01:00:00Z',
			updated_at: '2026-12-03T01:00:00Z',
			web_url: 'https://gitlab.example.com/team/api/-/merge_requests/12',
		});
	});

	it('simplifyTodo truncates long bodies', () => {
		const t = gf.simplifyTodo({ id: 1, action_name: 'review_requested', target_type: 'MergeRequest', target: { title: 'X' }, project: { path_with_namespace: 'team/api' }, author: { username: 'an' }, body: 'y'.repeat(500), state: 'pending' });
		assert.equal(t.body.length, 300);
		assert.equal(t.project, 'team/api');
	});
});

describe('merge requests', () => {
	it('review requests across all projects: scope=all + reviewer_username from /user', async () => {
		const { json, requests } = await run({
			params: { resource: 'mergeRequest', operation: 'getMany', role: 'reviewer', state: 'opened', project: '', limit: 5 },
			routes: { 'GET /user': ME, 'GET /merge_requests': [mr()] },
		});
		assert.deepEqual(requests.map((r) => `${r.method} ${r.path}`), ['GET /user', 'GET /merge_requests']);
		assert.deepEqual(requests[1].qs, { state: 'opened', per_page: 5, order_by: 'updated_at', reviewer_username: 'cuong', scope: 'all' });
		assert.equal(requests[1].credential, 'gitLabDevflowApi');
		assert.equal(json[0].title, 'Add OTP login');
		assert.equal(json[0].description, undefined);
	});

	it('one project, any role: no scope, no user lookup', async () => {
		const { requests } = await run({
			params: { resource: 'mergeRequest', operation: 'getMany', role: 'any', state: 'merged', project: 'team/api', search: 'otp' },
			routes: { 'GET /projects/team%2Fapi/merge_requests': [] },
		});
		assert.equal(requests.length, 1);
		assert.deepEqual(requests[0].qs, { state: 'merged', per_page: 50, search: 'otp', order_by: 'updated_at' });
	});

	it('Simplify off returns the raw object', async () => {
		const { json } = await run({
			params: { resource: 'mergeRequest', operation: 'get', project: 'team/api', iid: 12, simplify: false },
			routes: { 'GET /projects/team%2Fapi/merge_requests/12': mr() },
		});
		assert.equal(json[0].description, 'long text that should not be in the simplified output');
	});

	it('getChanges summarises each file and trims the diff', async () => {
		const diff = ['@@ -1,2 +1,3 @@', ' a', '-b', '+c', '+d', ...Array(60).fill('+x')].join('\n');
		const { json } = await run({
			params: { resource: 'mergeRequest', operation: 'getChanges', project: 'team/api', iid: 12, diffLines: 5 },
			routes: {
				'GET /projects/team%2Fapi/merge_requests/12/diffs': [
					{ new_path: 'src/a.ts', old_path: 'src/a.ts', diff, new_file: false, deleted_file: false, renamed_file: false },
					{ new_path: 'src/b.ts', old_path: 'src/old.ts', diff: '', renamed_file: true },
				],
			},
		});
		assert.equal(json[0].change, 'modified');
		assert.equal(json[0].added, 62);
		assert.equal(json[0].removed, 1);
		assert.match(json[0].diff, /^@@ -1,2 \+1,3 @@\n a\n-b\n\+c\n\+d\n… 60 more lines$/);
		assert.equal(json[1].change, 'renamed');
		assert.equal(json[1].old_file, 'src/old.ts');
	});
});

describe('pipelines', () => {
	it('getMany filters by branch and status, newest first', async () => {
		const { json, requests } = await run({
			params: { resource: 'pipeline', operation: 'getMany', project: 'https://gitlab.example.com/team/api', ref: 'main', status: 'failed', limit: 3 },
			routes: { 'GET /projects/team%2Fapi/pipelines': [pipeline()] },
		});
		assert.deepEqual(requests[0].qs, { ref: 'main', status: 'failed', per_page: 3, order_by: 'id', sort: 'desc' });
		assert.deepEqual(json[0], {
			id: 555, project: 'team/api', status: 'failed', ref: 'main', sha: 'abcdef12', source: 'push', user: 'an', duration: 321,
			created_at: '2026-12-03T00:00:00Z', updated_at: '2026-12-03T00:05:00Z', web_url: 'https://gitlab.example.com/team/api/-/pipelines/555',
		});
	});

	it('"latest" resolves the latest pipeline of a branch', async () => {
		const { json, requests } = await run({
			params: { resource: 'pipeline', operation: 'get', project: 'team/api', pipelineId: 'Latest', ref: 'dev' },
			routes: { 'GET /projects/team%2Fapi/pipelines/latest': pipeline({ ref: 'dev' }) },
		});
		assert.deepEqual(requests[0].qs, { ref: 'dev' });
		assert.equal(json[0].ref, 'dev');
	});

	it('getFailedJobs returns each failed job with the end of its log', async () => {
		const { json, requests } = await run({
			params: { resource: 'pipeline', operation: 'getFailedJobs', project: 'team/api', pipelineId: '555', logLines: 2 },
			routes: {
				'GET /projects/team%2Fapi/pipelines/555': pipeline(),
				'GET /projects/team%2Fapi/pipelines/555/jobs': [{ id: 9, name: 'test', stage: 'test', status: 'failed', failure_reason: 'script_failure', duration: 40, web_url: 'u' }],
				'GET /projects/team%2Fapi/jobs/9/trace': 'line1\nline2\n\u001b[31mERROR: exit 1\u001b[0m\n',
			},
		});
		assert.deepEqual(requests[1].qs, { scope: 'failed', per_page: 100 });
		const trace = requests[2];
		assert.equal(trace.json, false);
		assert.equal(trace.encoding, 'text');
		assert.equal(json[0].name, 'test');
		assert.equal(json[0].failure_reason, 'script_failure');
		assert.equal(json[0].log_tail, 'line2\nERROR: exit 1');
	});

	it('getFailedJobs says so when nothing failed, and Log Lines 0 skips logs', async () => {
		const none = await run({
			params: { resource: 'pipeline', operation: 'getFailedJobs', project: 'team/api', pipelineId: '1', logLines: 0 },
			routes: { 'GET /projects/team%2Fapi/pipelines/1': pipeline({ id: 1, status: 'success' }), 'GET /projects/team%2Fapi/pipelines/1/jobs': [] },
		});
		assert.equal(none.json[0].message, 'No failed jobs in this pipeline');
	});
});

describe('project by name', () => {
	const projects = [
		{ id: 1, name: 'shop-api', path: 'shop-api', path_with_namespace: 'acme/shop-api' },
		{ id: 2, name: 'shop-api-docs', path: 'shop-api-docs', path_with_namespace: 'acme/shop-api-docs' },
	];

	it('"shop-api" resolves to the member project with that exact name, then lists its MRs', async () => {
		const { json, requests } = await run({
			params: { resource: 'mergeRequest', operation: 'getMany', role: 'any', state: 'opened', project: 'shop-api' },
			routes: {
				'GET /projects/shop-api': () => {
					const e = new Error('404 Project Not Found');
					e.httpCode = '404';
					throw e;
				},
				'GET /projects': projects,
				'GET /projects/acme%2Fshop-api/merge_requests': [mr({ iid: 1 }), mr({ iid: 2 }), mr({ iid: 3 })],
			},
		});
		assert.deepEqual(requests.map((r) => r.path), ['/projects/shop-api', '/projects', '/projects/acme%2Fshop-api/merge_requests']);
		assert.deepEqual(requests[1].qs, { search: 'shop-api', membership: true, simple: true, per_page: 50, order_by: 'last_activity_at' });
		assert.equal(json.length, 3);
	});

	it('a project used by several sections is looked up once', async () => {
		const { requests } = await run({
			params: { resource: 'myWork', operation: 'getSummary', sections: ['failedPipelines'], projects: 'team/api, team/api' },
			routes: { 'GET /user': ME, 'GET /projects/team%2Fapi': { path_with_namespace: 'team/api' }, 'GET /projects/team%2Fapi/pipelines': [] },
		});
		assert.equal(requests.filter((r) => r.path === '/projects/team%2Fapi').length, 1);
	});

	const notFound = () => {
		const e = new Error('404 Project Not Found');
		e.httpCode = '404';
		throw e;
	};

	it('several equally good matches: asks for the full path', async () => {
		await assert.rejects(
			run({
				params: { resource: 'pipeline', operation: 'getMany', project: 'api' },
				routes: { 'GET /projects/api': notFound, 'GET /projects': [{ path: 'api', name: 'api', path_with_namespace: 'a/api' }, { path: 'api', name: 'api', path_with_namespace: 'b/api' }] },
			}),
			/Several projects match "api": a\/api, b\/api/,
		);
	});

	it('no match: says the project was not found', async () => {
		await assert.rejects(
			run({ params: { resource: 'pipeline', operation: 'getMany', project: 'nope' }, routes: { 'GET /projects/nope': notFound, 'GET /projects': [] } }),
			/Project "nope" not found among the projects you are a member of/,
		);
	});

	it('other errors (401) are not hidden by the lookup', async () => {
		await assert.rejects(
			run({
				params: { resource: 'pipeline', operation: 'getMany', project: 'shop-api' },
				routes: {
					'GET /projects/shop-api': () => {
						const e = new Error('401 Unauthorized');
						e.httpCode = '401';
						throw e;
					},
				},
			}),
			NodeApiError,
		);
	});
});

describe('to-dos and issues', () => {
	it('pending to-dos', async () => {
		const { json, requests } = await run({
			params: { resource: 'todo', operation: 'getMany', state: 'pending', limit: 10 },
			routes: { 'GET /todos': [{ id: 1, action_name: 'mentioned', target_type: 'Issue', target: { title: 'Bug' }, project: { path_with_namespace: 'team/api' }, author: { username: 'an' }, body: '@cuong look', state: 'pending', target_url: 'u' }] },
		});
		assert.deepEqual(requests[0].qs, { state: 'pending', per_page: 10 });
		assert.equal(json[0].action, 'mentioned');
	});

	it('issues assigned to me with labels', async () => {
		const { json, requests } = await run({
			params: { resource: 'issue', operation: 'getMany', role: 'assignee', state: 'opened', project: '', labels: 'bug' },
			routes: { 'GET /user': ME, 'GET /issues': [{ iid: 7, title: 'Crash', state: 'opened', labels: ['bug'], references: { full: 'team/api#7' }, author: { username: 'an' }, assignees: [{ username: 'cuong' }], web_url: 'u' }] },
		});
		assert.deepEqual(requests[1].qs, { state: 'opened', labels: 'bug', per_page: 50, order_by: 'updated_at', assignee_username: 'cuong', scope: 'all' });
		assert.equal(json[0].project, 'team/api');
		assert.deepEqual(json[0].assignees, ['cuong']);
	});
});

describe('my work summary', () => {
	const routes = {
		'GET /user': ME,
		'GET /todos': [{ id: 1, action_name: 'review_requested', target: { title: 'Add OTP' }, project: { path_with_namespace: 'team/api' } }],
		'GET /merge_requests': (req) => (req.qs.reviewer_username ? [mr()] : [mr({ iid: 13, title: 'Mine', author: { username: 'cuong' } })]),
		'GET /issues': [],
		'GET /projects/team%2Fapi/pipelines': [pipeline()],
		'GET /projects/team%2Fweb/pipelines': [],
	};

	it('collects every section in one item', async () => {
		const { json, requests } = await run({
			params: {
				resource: 'myWork',
				operation: 'getSummary',
				sections: ['todos', 'reviewRequests', 'myMergeRequests', 'assignedIssues', 'failedPipelines'],
				projects: 'team/api, team/web',
				sinceDays: 2,
				onlyMine: true,
				perSection: 5,
			},
			routes,
		});
		assert.equal(json.length, 1);
		const s = json[0];
		assert.equal(s.user, 'cuong');
		assert.equal(s.review_requests[0].title, 'Add OTP login');
		assert.equal(s.my_merge_requests[0].title, 'Mine');
		assert.deepEqual(s.assigned_issues, []);
		assert.equal(s.failed_pipelines[0].project, 'team/api');
		assert.deepEqual(s.counts, { todos: 1, review_requests: 1, my_merge_requests: 1, assigned_issues: 0, failed_pipelines: 1 });
		assert.equal(requests.filter((r) => r.path === '/user').length, 1, '/user fetched once');
		const pipe = requests.find((r) => r.path === '/projects/team%2Fapi/pipelines');
		assert.equal(pipe.qs.status, 'failed');
		assert.equal(pipe.qs.username, 'cuong');
		assert.equal(pipe.qs.per_page, 5);
		assert.ok(Date.now() - Date.parse(pipe.qs.updated_after) < 2 * 86400000 + 60000);
	});

	it('only the selected sections are requested', async () => {
		const { json, requests } = await run({ params: { resource: 'myWork', operation: 'getSummary', sections: ['todos'] }, routes });
		assert.deepEqual(requests.map((r) => r.path), ['/user', '/todos']);
		assert.equal(json[0].review_requests, undefined);
	});
});

describe('errors', () => {
	it('wraps API failures in NodeApiError', async () => {
		await assert.rejects(run({ params: { resource: 'todo', operation: 'getMany' }, routes: {} }), NodeApiError);
	});

	it('continueOnFail turns the failure into an error item', async () => {
		const { json } = await run({ params: { resource: 'todo', operation: 'getMany' }, routes: {}, continueOnFail: true });
		assert.match(json[0].error, /GitLab API error on GET \/todos/);
	});

	it('trailing slashes in the server URL are ignored', async () => {
		const { requests } = await run({ params: { resource: 'todo', operation: 'getMany' }, routes: { 'GET /todos': [] }, server: 'https://gitlab.example.com///' });
		assert.equal(requests[0].path, '/todos');
	});
});

describe('parameter layout', () => {
	const description = new GitLabDevflow().description;
	function resolve(values) {
		const node = { id: '1', name: 'GitLab DevFlow', type: 'gitLabDevflow', typeVersion: 1, position: [0, 0], parameters: values };
		node.parameters = NodeHelpers.getNodeParameters(description.properties, values, true, false, node, description);
		return { params: node.parameters, issues: NodeHelpers.getNodeParametersIssues(description.properties, node, description) };
	}

	it('is usable as an AI tool and defaults to My Work', () => {
		assert.equal(description.usableAsTool, true);
		assert.equal(resolve({}).params.resource, 'myWork');
		assert.equal(resolve({}).params.operation, 'getSummary');
	});

	const filled = {
		'myWork/getSummary': {},
		'mergeRequest/getMany': {},
		'mergeRequest/get': { project: 'team/api', iid: 1 },
		'mergeRequest/getChanges': { project: 'team/api', iid: 1 },
		'pipeline/getMany': { project: 'team/api' },
		'pipeline/get': { project: 'team/api', pipelineId: 'latest' },
		'pipeline/getFailedJobs': { project: 'team/api', pipelineId: '5' },
		'todo/getMany': {},
		'issue/getMany': {},
	};
	for (const [key, fields] of Object.entries(filled)) {
		const [resource, operation] = key.split('/');
		it(`${key} resolves with no issues`, () => {
			const { params, issues } = resolve({ resource, operation, ...fields });
			assert.equal(params.operation, operation);
			assert.equal(issues, null);
		});
	}

	it('required project is reported when missing', () => {
		const { issues } = resolve({ resource: 'pipeline', operation: 'getMany' });
		assert.ok(issues.parameters.project);
	});
});

describe('project filters on My Work and To-Do', () => {
	it('My Work with Projects only shows those projects', async () => {
		const { json } = await run({
			params: { resource: 'myWork', operation: 'getSummary', sections: ['todos', 'reviewRequests'], projects: 'team/api', perSection: 5 },
			routes: {
				'GET /user': ME,
				'GET /todos': [{ id: 1, project: { path_with_namespace: 'team/web' } }, { id: 2, project: { path_with_namespace: 'team/api' } }],
				'GET /merge_requests': [mr({ references: { full: 'team/web!1' } }), mr()],
			},
		});
		assert.deepEqual(json[0].todos.map((t) => t.id), [2]);
		assert.deepEqual(json[0].review_requests.map((m) => m.project), ['team/api']);
	});

	it('My Work with empty Projects takes failed pipelines from recently active projects', async () => {
		const { json, requests } = await run({
			params: { resource: 'myWork', operation: 'getSummary', sections: ['failedPipelines'], projects: '', sinceDays: 1 },
			routes: {
				'GET /user': ME,
				'GET /projects': [{ path_with_namespace: 'team/api' }],
				'GET /projects/team%2Fapi/pipelines': [pipeline()],
			},
		});
		assert.equal(json[0].failed_pipelines[0].project, 'team/api');
		assert.equal(requests.find((r) => r.path === '/projects').qs.per_page, 20);
	});

	it('To-Do Get Many filtered by project', async () => {
		const { json } = await run({
			params: { resource: 'todo', operation: 'getMany', state: 'pending', projects: 'team/api', limit: 10 },
			routes: { 'GET /todos': [{ id: 1, project: { path_with_namespace: 'team/web' } }, { id: 2, project: { path_with_namespace: 'team/api' } }] },
		});
		assert.deepEqual(json.map((t) => t.id), [2]);
	});
});
