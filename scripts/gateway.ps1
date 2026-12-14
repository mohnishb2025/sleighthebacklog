# Runs a pnpm script (head-elf or krampus) for local use.
# Usage: & .\scripts\gateway.ps1 head-elf run   |   & .\scripts\gateway.ps1 krampus run
# The elves and Krampus use Factory's own models (claude-sonnet-5, claude-opus-5-5, claude-fable-5.1), billed to the
# Factory account droid is logged in with. AI_GATEWAY_API_KEY is loaded too, from the user environment, in case you
# switch elves.json or KRAMPUS_MODEL to the Vercel AI Gateway models (anthropic/...). It is never printed.
$env:AI_GATEWAY_API_KEY = [Environment]::GetEnvironmentVariable('AI_GATEWAY_API_KEY', 'User')
if (-not $env:KRAMPUS_MODEL) { $env:KRAMPUS_MODEL = 'claude-opus-5-5' }
Set-Location (Split-Path -Parent $PSScriptRoot)
pnpm @args
