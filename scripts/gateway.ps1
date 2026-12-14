# Runs a pnpm script with droid pointed at Vercel AI Gateway models.
# Usage: & .\scripts\gateway.ps1 head-elf run   |   & .\scripts\gateway.ps1 krampus run
# The key comes from the user environment variable AI_GATEWAY_API_KEY (set by `vercel setup gateway`). It is never printed.
$env:AI_GATEWAY_API_KEY = [Environment]::GetEnvironmentVariable('AI_GATEWAY_API_KEY', 'User')
if (-not $env:AI_GATEWAY_API_KEY) { Write-Error 'AI_GATEWAY_API_KEY is not set in the user environment'; exit 1 }
$env:KRAMPUS_MODEL = 'anthropic/claude-opus-5.5'
Set-Location (Split-Path -Parent $PSScriptRoot)
pnpm @args
