<div align="center">

<img src="assets/mistral-vibe-logo.png" alt="pi-mistral" width="96" />

# pi-mistral

**Your Mistral Vibe subscription**, inside Pi.

[npm](https://www.npmjs.com/package/pi-mistral) ·
[GitHub](https://github.com/sting-lon/pi-mistral) ·
[Issues](https://github.com/sting-lon/pi-mistral/issues)

</div>

<br />

## Install

```bash
pi install npm:pi-mistral
```

## Login

```text
/login mistral-vibe
```

Choose **Sign in with an account**. The browser opens the Mistral sign-in page, and Pi waits
until you approve it.

Pi stores the key in its credential store. To replace the key, run `/login mistral-vibe` again.

## Models

Run `/model` and pick a `mistral-vibe/*` entry.

## Troubleshooting

- If `/model` shows no `mistral-vibe` entries, run `/login mistral-vibe` first.
- If requests fail with `Cannot determine the Mistral Vibe CLI version from PyPI`, Pi could not
  reach pypi.org when it started. Run `/reload` once pypi.org is reachable.
- If requests fail with an authentication error, Mistral revoked the key. Run
  `/login mistral-vibe` again.

## Uninstall

```bash
pi remove npm:pi-mistral
```
