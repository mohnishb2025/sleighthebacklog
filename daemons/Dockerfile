# Night Workshop daemons: Head Elf and Krampus run from this one image.
# The image holds only tools. start.sh clones the public repo when an instance starts,
# so the loops always run the code on main.
FROM mcr.microsoft.com/playwright:v1.66.0-noble

ENV DEBIAN_FRONTEND=noninteractive \
    PNPM_HOME=/root/.local/share/pnpm \
    PATH=/root/.local/share/pnpm:/root/.local/bin:/root/bin:/usr/local/bin:$PATH

# git, curl and the GitHub CLI (gh pushes branches, opens and merges pull requests).
RUN apt-get update \
 && apt-get install -y --no-install-recommends git curl ca-certificates gnupg \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# pnpm (same version as the repo's packageManager) and the Vercel CLI (for `vercel board`).
RUN corepack enable \
 && corepack prepare pnpm@10.28.2 --activate \
 && npm install -g vercel@69.1.0

# Factory droid CLI. The installer's target folder varies, so link it onto PATH.
RUN curl -fsSL https://app.factory.ai/cli | sh \
 && DROID="$(command -v droid || find / -xdev -type f -name droid -perm -u+x 2>/dev/null | head -n 1)" \
 && test -n "$DROID" \
 && ln -sf "$DROID" /usr/local/bin/droid \
 && droid --version

# droid's custom models point at Vercel AI Gateway; the key comes from AI_GATEWAY_API_KEY at run time.
COPY factory-settings.json /root/.factory/settings.json
COPY start.sh /app/start.sh

WORKDIR /work
CMD ["sh", "/app/start.sh", "head-elf"]
