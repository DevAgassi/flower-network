# Security policy

## Report a vulnerability

Please do not open a public issue, discussion or pull request about a vulnerability.

Report it privately: **[Security → Report a vulnerability](https://github.com/DevAgassi/flower-network/security/advisories/new)**. Tell us:

- what an attacker can do, and what they need for it (an account, a role, a link);
- the steps, on your own copy of the project;
- the commit or version you looked at.

We answer in the report, fix the problem there and publish it after the fix is released.

## Rules for testing

- Test your own installation ([how to start one](README.md)), never a running shop.
- No tests against payment, fiscal, mail or map providers.
- No denial of service, spam or social engineering.
- If you see data of real people, stop and report it.

## Supported versions

Only the latest commit of `main` gets fixes.

How the system is protected: [docs/modules/platform/security.md](docs/modules/platform/security.md).
