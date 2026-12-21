# PocketFun public CI

This public repository contains the GitHub Actions workflow for checking approved commits from the private `Lovappen/PocketFun` repository.

## Run the checks

1. Add the public key as a read-only deploy key on `Lovappen/PocketFun`. Store the corresponding private key in this repository's Actions secret `POCKETFUN_READ_KEY`.
2. In **Actions**, open **PocketFun repository checks** and select **Run workflow** on this repository's `main` branch.
3. Enter the full lowercase 40-character SHA of a commit reachable from PocketFun's `main` branch. Select a GitHub-hosted Ubuntu, macOS, or Windows runner.

The workflow checks README presence and Git whitespace, exports the selected commit to a temporary directory and runs its Node 24 tests. The default macOS runner also builds and validates the Web packages. Ubuntu and Windows run repository checks and tests only.

Checkout uses a read-only deploy key with strict SSH host verification and removes the temporary credentials before private code runs. Only commits reachable from main are eligible. Private tasks run with a minimal environment and suppressed output. No cache, artifact or release is published.

After a successful Web build, macOS runs the private Chromium smoke suite on loopback. Browser output stays on the ephemeral runner.
