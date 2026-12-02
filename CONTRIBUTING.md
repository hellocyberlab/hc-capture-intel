# Contributing

Thanks for helping improve HC Capture Intel.

## Bugs and ideas

Open an issue with the templates provided. For bugs, include the browser and version, the
extension version (shown in the popup), the page where it happened if it's public, and
the steps to reproduce.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Load the folder unpacked (`chrome://extensions` → Developer mode → Load unpacked).
   `config.js` points at `http://localhost:8000` in development.
3. Keep changes focused. No new runtime dependencies or remote code: the extension must
   stay readable as shipped, and Manifest V3 forbids remotely hosted code.
4. Never request a new permission without explaining why in the pull request. Permissions
   are what users and reviewers look at first.
5. Run `npm run release:check` before you open the pull request (CI runs it too).
6. Leave `config.js` on `development` and `manifest.json`'s version unchanged; releases set them.

## Style

Plain modern JavaScript (ES modules in the service worker), 4-space indentation, no framework.
Escape anything that comes from a page or from the API before it reaches `innerHTML`.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
