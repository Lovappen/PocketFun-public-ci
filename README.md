# PocketFun public CI

This public repository contains the GitHub Actions workflow for checking approved commits from the private `Lovappen/PocketFun` repository.

## Run the checks

1. Add the public key as a read-only deploy key on `Lovappen/PocketFun`. Store the corresponding private key in this repository's Actions secret `POCKETFUN_READ_KEY`.
2. In **Actions**, open **PocketFun repository checks** and select **Run workflow** on this repository's `main` branch.
3. Enter the full lowercase 40-character SHA of a commit reachable from PocketFun's `main` branch. Keep the default `all` to run macOS, Windows, and Ubuntu in parallel. Windows defaults to the same windows-2022 image used for Pocket SDK verification. Single-runner checks also support windows-latest.

A failure on one platform leaves the other jobs running. Every runner checks README presence and Git whitespace, exports the selected commit to a temporary directory, runs its Node 24 tests, builds the native Guest packages, and validates the Flutter host with analysis, tests, a debug build and a desktop smoke run. Before launching the debug application, Windows and Ubuntu build the production entry point in release mode and check that both the executable and bundled Pocket DLL or SO are present and nonempty. Release output stays on the runner.

| Runner | Additional coverage |
| --- | --- |
| macOS | Builds the Web packages and runs the Chromium smoke suite |
| Ubuntu | Runs the Linux Flutter window with Xvfb, Openbox and Mesa software rendering |
| Windows | Runs the Windows Flutter window and verifies the process exit code and smoke completion marker |

On Windows, the non-interactive runner can supply one Flutter lifecycle transition after the embedded SystemUI presents its first frame. The smoke still verifies the Pocket session foreground state, the bundled game's first frame and compositor focus, and return to SystemUI. CI reports simulated lifecycle explicitly. Interactive OS focus requires a separate desktop check.

Checkout uses a read-only deploy key with strict SSH host verification and removes the temporary credentials before private code runs. Only commits reachable from main are eligible. Private tasks run with a minimal environment and suppressed output. No cache, artifact or release is published.

The Flutter SDK and Pocket dependency are pinned in the workflow. Generated projects and build output stay on the ephemeral runner.

## Volt Wing Pages preview

Run **Deploy VoltWing Web demo** on main with the full PocketFun and Pocket SDK commit hashes. PocketFun must belong to main. Pocket SDK must belong to main or match the exact, independently reviewed POCKET_SDK_PREVIEW_SHA set by a maintainer on the restricted build environment. The main-only `pocket-sdk-read` environment provides the separate read-only SDK checkout key. The build verifies the Pocket-only site in Chromium under the project subpath. Deployment uses a one-day Pages artifact containing only the playable package and its runtime assets. The public site remains live until replaced or disabled. Regular checks do not publish previews.

For a full-content renderer comparison, set `intact_baseline` to the full SHA of an earlier commit in the selected SDK history. Keep both legacy comparison options off. Use `verify_only=true` for experiments. The check reuses the same guest, assets and browser host, compares the 121-frame opening and 325-frame sweep, and measures separate A/B/B/A rounds without reading back the timed frames. A third 276-frame trace checks a full-screen skill, playback of a real voice cue and control recovery. A mismatch reports the first differing frame within its trace. The public report contains numeric timings, counts, engine byte sizes and WebAssembly memory sizes only. A frame mismatch blocks deployment.
