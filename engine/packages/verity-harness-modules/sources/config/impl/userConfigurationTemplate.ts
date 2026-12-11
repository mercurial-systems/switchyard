/**
 * The commented starter configuration written to a fresh installation's global verity-harness.toml.
 * Every setting ships commented out so the built-in defaults keep applying until the person
 * deliberately uncomments one.
 */
export const VERITY_HARNESS_TOML_TEMPLATE = `# Verity Harness configuration.
# Uncomment only the settings you want to change. Verity Harness uses its built-in defaults for
# everything left commented out.

# [defaults]
# provider = "codex"
# model = "openai/gpt-5.6-sol"
# effort = "medium"
# permission_mode = "read_only"
# service_tier = "default"
# instructions = "Additional instructions for every Verity Harness session."

# Bootstrap this standalone installation from the local profile when deploying a remote.
# Both fields are required. Startup fills missing profile fields only; later edits are preserved.
# Machine configuration only; not supported in team mode.
# [profile]
# name = "Your name"
# email = "you@example.com"

# [settings]
# Who every agent says it is: identity_prompt opens each prompt and identity_name is the name the
# prompts use. Machine configuration only; a project's verity-harness.toml cannot change them.
# identity_name = "Verity"
# identity_prompt = "You are a Verity agent working inside Switchyard"
# The Switchyard brings its own organization, so the engine creates no bot of its own. Set this to
# true to have it create one admin Harness Coordinator bot on first start.
# seed_coordinator_bot = false
# inference_max_retries = 10
# max_collaborators = 5
# max_collaboration_depth = 3
# tool_result_retention_days = 7
# compact_completed_turns = false
# completion_chime = false
# daemon_heap_snapshots = false
# durable_global_event_queue = false
# Mobile sync, the menu bar app, the mobile connector, Tailcat exposure and trace export are
# always off in this build; their settings are accepted but have no effect.
# show_reasoning = false
# show_usage = false

# Ethan mode is token-max mode for token-rich users: always retry forever on every error, keep
# consuming tokens, and survive failures providers classify as fatal. Explicit cancellation and
# daemon shutdown still stop it.
# [settings.ethan]
# enabled = false

# [features]
# cross_workspace = true
# workflows = true
# workspaces = true

# [feature.codemode]
# enabled = false
# engine = "monty"

# Team deployments expose an authenticated TCP HTTP API instead of the private local socket.
# [feature.team]
# enabled = false
# host = "0.0.0.0"
# port = 3000
# workos_client_id = "client_01EXAMPLE"
# workos_organization_id = "org_01EXAMPLE"
# owner_workos_user_id = "user_01EXAMPLE"
#
# Enterprise deployments may instead verify JWT access tokens from their own OAuth authorization
# server. Apps sign in with the authorization code flow and PKCE, talking to these endpoints
# directly; the daemon never sees codes or refresh tokens. Use a unique audience per deployment.
# [feature.team]
# enabled = true
# authentication = "jwt"
# owner_user_id = "user-123"
#
# [feature.team.jwt]
# name = "Acme SSO"
# authorization_url = "https://sso.acme.example/oauth/authorize"
# token_url = "https://sso.acme.example/oauth/token"
# refresh_url = "https://sso.acme.example/oauth/token"
# client_id = "verity"
# scope = "openid"
# issuer = "https://sso.acme.example"
# audience = "https://verity.acme.example"
# user_id_claim = "sub"
# algorithms = ["RS256"]
# Exactly one key source: jwks_url, public_key (PEM), or secret_env (HS256/384/512, >= 32 bytes).
# The daemon downloads jwks_url at startup and every jwks_refresh_interval_sec (default 3600).
# jwks_url = "https://sso.acme.example/.well-known/jwks.json"
# jwks_refresh_interval_sec = 3600

# [workspace]
# setup_commands = ["pnpm install"]
# Project files copied into every workspace and re-copied whenever the project root
# copy changes, such as gitignored .env files. Sync is one-way: the root copy wins.
# sync = [".env"]
# Synced like sync, and additionally protected from writing without Full access.
# protected_sync = [".env.production"]

# [theme]
# primary = "default"
# secondary = "dim"
# accent = "cyan"
# brand = "ansi:202"
# success = "green"
# warning = "yellow"
# error = "red"

# [network]
# allowed_domains = ["api.example.com", "*.example.org"]
# denied_domains = ["uploads.example.org"]
# allowed_ports = [443]
# allowed_loopback_ports = [3000]
# allow_local_binding = false

# Existing workspace-relative files and directories that require Full access to modify, and
# absolute host folders no restricted mode may write.
# Missing paths are ignored until the session is recreated.
# The highest mode any request may use; auto and full_access are refused until raised here.
# Repository setup_commands run with Full access, so they run only when turned on here.
# Host paths no restricted file tool or shell may read (key material): absolute or ~/, with *, ?
# and ** patterns expanded to the paths that exist when the daemon starts. Agents that bring their
# own tools (Codex) read under their own sandbox instead.
# These three are machine settings: a project's verity-harness.toml cannot change them.
# [permissions]
# protected_paths = ["master-plans", ".env.production", "/srv/company-code"]
# protected_read_paths = ["~/.ssh", "/srv/company-code/**/*.key"]
# max_permission_mode = "workspace_write"
# allow_workspace_setup_commands = false

# [p2p]
# name = "My Mac"
# enable_direct = false
# enable_iroh = true
# enable_ssh = false
# expose_api = false
# role = "primary"
#
# [p2p.direct]
# listen = "0.0.0.0:7443"
#
# [p2p.iroh]
# relay_url = "https://relay.example.com"

# [presence]
# current = "available"
# fallback = "away"
# until = "2026-12-31T18:00:00Z"

# [presence.states.available]
# title = "Available"
# emoji = "🟢"
# prompt = "The user is currently available."
# answer_wait = "15 minutes"

# [providers]
# Providers start disabled and the local credential scan enables discovered accounts.
# default_enable = false

# Codex with an OpenAI API key. A ChatGPT sign-in runs through the codex_cli harness instead.
# [providers.codex]
# type = "codex"
# enabled = true
# api_key = "your-openai-api-key"
# Set hidden = true to leave this provider out of model pickers, for example behind a smart provider.
# Existing sessions keep working on it. Restart after changing hidden.
# hidden = false
# base_url = "https://api.openai.com/v1"
# transport = "auto"
# include_models = ["openai/gpt-5.6-sol"]
# exclude_models = []
# include_subagent_models = ["openai/gpt-5.6-terra"]
# exclude_subagent_models = []

# [providers.claude]
# type = "claude"
# enabled = true
# config_dir = "/absolute/path/to/claude/config"
# executable = "/absolute/path/to/claude"
# oauth_token = "token"
# include_models = ["anthropic/sonnet-5"]
# exclude_models = []
# include_subagent_models = ["anthropic/sonnet-5"]
# exclude_subagent_models = []

# [providers.grok]
# type = "grok"
# enabled = true
# api_key = "your-xai-api-key"
# base_url = "https://api.x.ai/v1"
# include_models = ["xai/grok-build"]
# exclude_models = []
# include_subagent_models = ["xai/grok-build"]
# exclude_subagent_models = []

# [providers.bedrock]
# type = "bedrock"
# enabled = true
# region = "us-east-1"
# The token itself, or the name of the variable holding it. The token written here wins.
# bearer_token = "your-amazon-bedrock-api-key"
# bearer_token_env_var = "AWS_BEARER_TOKEN_BEDROCK"
# Model that answers bedrock_web_search. Bedrock hosts Web Search on its GPT models, in
# us-east-1, us-east-2, and us-west-2 only. Defaults to GPT-5.6 Luna.
# search_model = "openai/gpt-5.6-luna"
# include_models = ["openai/gpt-5.6-sol"]
# exclude_models = []
# include_subagent_models = ["openai/gpt-5.6-sol"]
# exclude_subagent_models = []

# [providers.bedrock.model_overrides."openai/gpt-5.6-sol"]
# endpoint = "https://bedrock-mantle.us-east-1.api.aws"
# region = "us-east-1"
# transport = "mantle"

# A smart provider is a virtual account backed by compatible concrete providers. It picks a
# random starting account for each agent, stays there, and advances through this list only when
# that account is signed out or has exhausted its tokens. Missing providers, different provider
# kinds, unsupported models, and mismatched Bedrock regions are ignored for that route.
# [providers.smart]
# type = "smart"
# strategy = "round_robin"
# providers = ["codex-work", "codex-personal"]
# enabled = true
# include_subagent_models = ["openai/gpt-5.6-terra"]
# exclude_subagent_models = []

# Gemini powers the universal media and search tools rather than chat models, so it has no
# [providers.*] entry. The key written here wins over the GEMINI_API_KEY environment variable.
# [gemini]
# api_key = "your-gemini-api-key"

# The Harness Coordinator exports bots to Telegram and keeps each export in the database. Set
# api_url only to send every exported bot's requests to a self-hosted Bot API server.
# [telegram]
# api_url = "https://api.telegram.org"

# Extra folders to scan for skills, beside ~/.agents/skills. Each folder holds skill directories
# with a SKILL.md, exactly like ~/.agents/skills. Prefer absolute paths; a ~ prefix or a relative
# entry is resolved against your home folder. A project's own verity-harness.toml may name folders too,
# relative to that project's root; those add to this list rather than replacing it.
# [skills]
# directories = ["/opt/shared-skills", "/home/me/team-skills"]

# [docker]
# Choose exactly one of image or container.
# image = "my-project-dev:latest"
# container = "existing-container"
# workdir = "/workspace"
# socket_path = "/var/run/docker.sock"
# The following options apply only when image is set.
# name = "verity-harness-session"
# env = { NODE_ENV = "development" }
# mounts = [{ source = "/host/path", target = "/container/path", read_only = true }]

`;

export const MCP_TOML_TEMPLATE = `# Verity Harness MCP servers. Changes can be reloaded without restarting the daemon.

# [mcp_servers.local]
# command = "my-mcp-server"
# args = ["--stdio"]
# env = { API_TOKEN = "token" }
# cwd = "/absolute/working/directory"
# enabled = true
# startup_timeout_sec = 10
# tool_timeout_sec = 30
# enabled_tools = ["search"]
# disabled_tools = []

# [mcp_servers.remote]
# url = "https://example.com/mcp"
# http_headers = { "X-Client" = "Verity Harness" }
# bearer_token_env_var = "MCP_BEARER_TOKEN"
# enabled = true
# startup_timeout_sec = 10
# tool_timeout_sec = 30
# enabled_tools = ["search"]
# disabled_tools = []
`;
