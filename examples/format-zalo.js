// Code node "Format message" of examples/gitlab-to-zalo.workflow.json (Run Once for All Items).
// Turns GitLab DevFlow Trigger items into short Vietnamese messages. Zalo allows 2000 characters.
const clip = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const short = (p) => String(p ?? '').split('/').pop();
const what = (type, iid) => (type === 'MergeRequest' ? `MR !${iid}` : type === 'Issue' ? `issue #${iid}` : type === 'Commit' ? 'commit' : String(type ?? '').toLowerCase());
const todoAction = {
	review_requested: 'nhờ bạn review',
	mentioned: 'nhắc tới bạn ở',
	directly_addressed: 'gọi bạn ở',
	assigned: 'giao cho bạn',
	approval_required: 'cần bạn approve',
	build_failed: 'pipeline lỗi ở',
	unmergeable: 'không merge được',
	marked: 'thêm to-do',
};
const pipelineIcon = { failed: '❌', success: '✅', canceled: '⏹' };

return $input.all().flatMap((item) => {
	const e = item.json;
	const who = e.author_name || e.author || e.user || 'Ai đó';
	const where = short(e.project);
	let text = '';

	if (e.source === 'todo') {
		text = `🔔 ${e.author} ${todoAction[e.action] || e.action}: ${e.title || ''}\n📁 ${short(e.project)}${e.body ? `\n💬 ${clip(e.body, 300)}` : ''}\n🔗 ${e.target_url}`;
	} else if (e.source === 'pipeline') {
		text = `${pipelineIcon[e.status] || '•'} Pipeline #${e.id} ${e.status}: ${where}@${e.ref}\n👤 ${e.user || '?'}\n🔗 ${e.web_url}`;
	} else if (e.source === 'activity') {
		const target = `${what(e.target_type, e.iid)}${e.title ? ' ' + e.title : ''}`;
		switch (e.kind) {
			case 'push':
				text = `📦 ${who} đẩy ${e.commit_count} commit lên ${where}@${e.ref}${e.commit_title ? `\n📝 ${clip(e.commit_title, 200)}` : ''}`;
				break;
			case 'ref_created':
				text = `🌿 ${who} tạo ${e.ref_type === 'tag' ? 'tag' : 'nhánh'} ${e.ref} ở ${where}`;
				break;
			case 'ref_deleted':
				text = `🗑 ${who} xoá ${e.ref_type === 'tag' ? 'tag' : 'nhánh'} ${e.ref} ở ${where}`;
				break;
			case 'mr_opened':
				text = `🆕 ${who} mở ${target} · ${where}`;
				break;
			case 'mr_merged':
				text = `🔀 ${who} merge ${target} · ${where}`;
				break;
			case 'mr_approved':
				text = `👍 ${who} approve ${target} · ${where}`;
				break;
			case 'mr_closed':
				text = `⛔ ${who} đóng ${target} · ${where}`;
				break;
			case 'mr_updated':
				text = `✏️ ${who} cập nhật ${target} · ${where}`;
				break;
			case 'comment':
				text = `💬 ${who} bình luận ở ${target} · ${where}\n“${clip(e.comment, 400)}”`;
				break;
			case 'issue_opened':
				text = `🐞 ${who} mở ${target} · ${where}`;
				break;
			case 'issue_closed':
				text = `✔️ ${who} đóng ${target} · ${where}`;
				break;
			default:
				text = `• ${who} ${e.action} ${target} · ${where}`;
		}
		text += `\n🔗 ${e.web_url}`;
	} else {
		return [];
	}
	return [{ json: { text: clip(text, 1990) } }];
});
