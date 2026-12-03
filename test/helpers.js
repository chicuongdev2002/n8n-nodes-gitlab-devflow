// Minimal stand-in for n8n's IExecuteFunctions. Tests run against dist/, the code that ships.
const { GitLabDevflow } = require('../dist/nodes/GitLabDevflow/GitLabDevflow.node.js');

const NODE = { id: '1', name: 'GitLab DevFlow', type: 'n8n-nodes-gitlab-devflow.gitLabDevflow', typeVersion: 1, position: [0, 0], parameters: {} };
const API = 'https://gitlab.example.com/api/v4';

/**
 * Runs the node. `routes` maps "GET /path" to a response (or a function of the request).
 * Every request is recorded with its path relative to /api/v4 and its query.
 */
async function run({ params, items = [{ json: {} }], routes = {}, continueOnFail = false, server = 'https://gitlab.example.com/' }) {
	const requests = [];
	const ctx = {
		getInputData: () => items,
		getCredentials: async () => ({ server, accessToken: 'glpat-x' }),
		getNodeParameter: (name, i, fallback) => {
			const p = typeof params === 'function' ? params(i) : params;
			return name in p ? p[name] : fallback;
		},
		getNode: () => NODE,
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async (credential, options) => {
				const path = options.url.replace(API, '');
				const req = { credential, method: options.method, path, qs: options.qs, json: options.json, encoding: options.encoding };
				requests.push(req);
				const key = `${options.method} ${path}`;
				// Project lookups ("GET /projects/group%2Fname") succeed by default and are not
				// recorded, so tests only see the calls that matter to them.
				const lookup = path.match(/^\/projects\/([^/]+)$/);
				if (lookup && !(key in routes) && decodeURIComponent(lookup[1]).includes('/')) {
					requests.pop();
					return { id: 99, path_with_namespace: decodeURIComponent(lookup[1]) };
				}
				if (!(key in routes)) {
					const err = new Error(`404 Not Found: ${key}`);
					err.httpCode = '404';
					throw err;
				}
				const r = routes[key];
				return typeof r === 'function' ? r(req) : structuredClone(r);
			},
		},
	};
	const [out] = await new GitLabDevflow().execute.call(ctx);
	return { out, json: out.map((o) => o.json), requests };
}

const ME = { id: 7, username: 'cuong', name: 'Cuong' };

const mr = (over = {}) => ({
	id: 1001,
	iid: 12,
	title: 'Add OTP login',
	state: 'opened',
	draft: false,
	author: { username: 'an' },
	assignees: [{ username: 'an' }],
	reviewers: [{ username: 'cuong' }],
	source_branch: 'otp',
	target_branch: 'main',
	detailed_merge_status: 'mergeable',
	has_conflicts: false,
	user_notes_count: 3,
	head_pipeline: { status: 'success' },
	references: { full: 'team/api!12' },
	web_url: 'https://gitlab.example.com/team/api/-/merge_requests/12',
	created_at: '2026-12-01T01:00:00Z',
	updated_at: '2026-12-03T01:00:00Z',
	description: 'long text that should not be in the simplified output',
	...over,
});

const pipeline = (over = {}) => ({
	id: 555,
	iid: 40,
	status: 'failed',
	ref: 'main',
	sha: 'abcdef1234567890',
	source: 'push',
	user: { username: 'an' },
	duration: 321,
	created_at: '2026-12-03T00:00:00Z',
	updated_at: '2026-12-03T00:05:00Z',
	web_url: 'https://gitlab.example.com/team/api/-/pipelines/555',
	...over,
});

module.exports = { run, GitLabDevflow, API, ME, mr, pipeline };
