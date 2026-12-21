# PocketFun public CI

This public repository contains the GitHub Actions workflow for checking approved commits from the private `Lovappen/PocketFun` repository.

## Run the checks

1. Configure the Actions repository secret `POCKETFUN_READ_TOKEN` with read-only contents access to `Lovappen/PocketFun`.
2. In **Actions**, open **PocketFun repository checks** and select **Run workflow** on this repository's `main` branch.
3. Enter the full lowercase 40-character SHA of a commit reachable from PocketFun's `main` branch. Select a GitHub-hosted Ubuntu, macOS, or Windows runner.

The workflow checks that the selected commit contains `README.md` and passes Git's whitespace check against its parent commits. These are repository checks for the documentation stage. Application compilation and tests require a later workflow.

The token is scoped to checkout and Git credentials are removed after checkout. The workflow runs no PocketFun scripts. Private files stay on the ephemeral runner. The workflow publishes generic check results and creates no artifacts, caches, or releases.
