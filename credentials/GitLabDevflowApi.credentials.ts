import {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class GitLabDevflowApi implements ICredentialType {
	name = 'gitLabDevflowApi';
	displayName = 'GitLab DevFlow API';
	documentationUrl = 'https://docs.gitlab.com/user/profile/personal_access_tokens/';
	icon: Icon = {
		light: 'file:../nodes/GitLabDevflow/gitlab.svg',
		dark: 'file:../nodes/GitLabDevflow/gitlab.svg',
	};

	properties: INodeProperties[] = [
		{
			displayName: 'GitLab URL',
			name: 'server',
			type: 'string',
			default: 'https://gitlab.com',
			placeholder: 'https://gitlab.example.com',
			description: 'Base URL of your GitLab instance, without /api/v4',
		},
		{
			displayName: 'Access Token',
			name: 'accessToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Personal, project or group access token. The read_api scope is enough for every read operation.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'PRIVATE-TOKEN': '={{$credentials.accessToken}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.server.replace(/\\/+$/, "")}}/api/v4',
			url: '/user',
			method: 'GET',
		},
	};
}
