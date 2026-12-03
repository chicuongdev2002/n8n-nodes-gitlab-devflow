// Runs the "Format message" Code node of examples/gitlab-to-zalo.workflow.json.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'gitlab-to-zalo.workflow.json'), 'utf8'));
const code = wf.nodes.find((n) => n.name === 'Format message').parameters.jsCode;
const format = (...items) => new Function('$input', code)({ all: () => items.map((json) => ({ json })) }).map((i) => i.json.text);

describe('example: gitlab-to-zalo', () => {
	it('the Code node is the same as examples/format-zalo.js', () => {
		assert.equal(code.trim(), fs.readFileSync(path.join(__dirname, '..', 'examples', 'format-zalo.js'), 'utf8').trim());
	});

	it('every trigger feeds Format message, which feeds Send to Zalo', () => {
		for (const t of ['Project activity', 'My to-dos', 'Pipelines']) assert.equal(wf.connections[t].main[0][0].node, 'Format message');
		assert.equal(wf.connections['Format message'].main[0][0].node, 'Send to Zalo');
	});

	it('push', () => {
		const [t] = format({ source: 'activity', kind: 'push', author_name: 'An', project: 'acme/shop-api', ref: 'main', commit_count: 2, commit_title: 'fix login', web_url: 'u' });
		assert.equal(t, '📦 An đẩy 2 commit lên shop-api@main\n📝 fix login\n🔗 u');
	});

	it('merge request opened and comment', () => {
		const [opened, commented] = format(
			{ source: 'activity', kind: 'mr_opened', author_name: 'An', project: 'acme/shop-api', target_type: 'MergeRequest', iid: 12, title: 'Add OTP', web_url: 'u' },
			{ source: 'activity', kind: 'comment', author_name: 'Bình', project: 'acme/shop-api', target_type: 'MergeRequest', iid: 12, title: 'Add OTP', comment: 'Đổi tên biến này nhé', web_url: 'u#note_1' },
		);
		assert.equal(opened, '🆕 An mở MR !12 Add OTP · shop-api\n🔗 u');
		assert.equal(commented, '💬 Bình bình luận ở MR !12 Add OTP · shop-api\n“Đổi tên biến này nhé”\n🔗 u#note_1');
	});

	it('to-do and failed pipeline', () => {
		const [todo, pipe] = format(
			{ source: 'todo', action: 'review_requested', author: 'an', title: 'Add OTP', project: 'acme/shop-api', target_url: 'u' },
			{ source: 'pipeline', id: 555, status: 'failed', project: 'acme/shop-api', ref: 'main', user: 'an', web_url: 'p' },
		);
		assert.equal(todo, '🔔 an nhờ bạn review: Add OTP\n📁 shop-api\n🔗 u');
		assert.equal(pipe, '❌ Pipeline #555 failed: shop-api@main\n👤 an\n🔗 p');
	});

	it('the manual-test placeholder is not sent', () => {
		assert.deepEqual(format({ message: 'No matching activity in the last two days' }), []);
	});

	it('long comments stay under the Zalo limit', () => {
		const [t] = format({ source: 'activity', kind: 'comment', author: 'an', project: 'a/b', target_type: 'MergeRequest', iid: 1, comment: 'x'.repeat(5000), web_url: 'u' });
		assert.ok(t.length < 2000);
	});
});
