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

For full-content SDK replay, set `intact_baseline` to the full SHA of an earlier commit in the selected SDK history. Keep both legacy comparison options off. Use `verify_only=true` for experiments. These SDK comparisons use the same Guest, assets, inputs and backing dimensions.

| Comparison | `compare_host` | `pin_wasm` | What changes |
| --- | --- | --- | --- |
| Raster and engine | false | false | Only the WASM binary |
| Browser host | true | true | Only the browser scripts, using the same candidate WASM |
| Complete SDK | true | false | Each browser host runs its own WASM |

For a repeat-build audit, set `verify_rebuild=true`, `verify_only=true` and `verify_flagship=true`, and provide `intact_baseline`. Leave `guest_baseline`, `compare_host`, `pin_wasm`, `compare_scroll` and `compare_layers` unset. After the usual browser checks on the first build pair, the same runner builds each Web engine again from its prepared SDK tree. For each version, the report gives the original and repeat byte counts and an equality flag (`1` for equal) for the WASM file and its code, data, name, other standard and other custom section groups. Group sizes include section framing and exclude the eight-byte module header. WASM differences are reported. An invalid module or a difference in either browser script fails verification. This checks repeatability on one runner and publishes no artifacts or digests.

To compare Guest bytecode, set `guest_baseline` to the full lowercase SHA of a distinct PocketFun main ancestor of `source_sha` and set `verify_only=true`. Leave `intact_baseline`, `compare_host`, `pin_wasm`, `compare_scroll` and `compare_layers` unset. The two game sources build with one selected SDK engine and browser host. Their staged packages must differ only in `app.qjbc`. The replay compares both versions and reports the mean Web advance time in milliseconds across the two timed rounds per version and scene. `verify_flagship=true` adds the stage-four trace. Guest comparisons publish no bundle.

To compare two complete release versions, set both `guest_baseline` and `intact_baseline` with `compare_host=true` and `verify_only=true`. Leave `pin_wasm`, `compare_scroll` and `compare_layers` unset. Each game source uses its own pinned packaging tools and the Web engine and host built from its selected SDK revision. Of the 13 staged files, the original HTML, PAK, configuration and six voice files must all match byte for byte. The Guest bytecode and active main-thread host must differ. The report records whether WASM also changed. The timings compare the two versions as a whole and cannot isolate an individual component. This mode publishes no bundle.

Newer reports may break down the actual P50 and P95 arrival observations when all 24 moves for a version have a valid dispatch timestamp and onset refresh match. Each selected observation reports event-to-dispatch, dispatch-to-onset refresh, onset refresh-to-draw and movement from onset to arrival, all in milliseconds. The four parts add up to that same observation's arrival time. The breakdown is omitted when coverage is incomplete.

The check compares a 121-frame opening, a 325-frame sweep with a half-screen event and a 276-frame full-screen skill trace with voice playback and control recovery. A mismatch reports the first differing frame within its trace and blocks deployment. Separate A/B/B/A rounds measure fixed windows without reading back timed frames. Timing, memory capacity and diagnostic counts are public. Browser logs and pixel data stay on the runner.

Newer full-content reports may split the late sweep (frames 205 through 324) using the half-screen start and exit frames matched in the correctness replay. The start frame is included and the exit frame is excluded. Each version pools the same two timed rounds and reports the count, mean and P95 inside and outside the event. Compare baseline and candidate within the same window. The two windows cover different game states, so their timing difference cannot isolate the cost of a layer.

Newer verification runs with `verify_flagship=true` may report optional `cpu*` sample counts. A separate browser page profiles the candidate's final 120 sustained-sweep advances and checks the first and last images against the replay. The sample counts cover this sweep window and are independent of flagship combat and the timed comparison. They break sampled CPU stacks down by advance, present, and other work, with a further breakdown inside present. Keep unknown samples in their reported buckets and treat an absent group as unavailable. The raw CPU profile stays on the ephemeral runner.

When the drawing breakdown is available, `cpuTexTriFloat` and `cpuTexQuad` count presentation samples with evidence of those paths. A sample can match both paths, so these two counts are independent of the main buckets. Four exclusive counts sum to `cpuResidual` and distinguish blending or span writes, replay orchestration, gradients, and other or unknown work. The workflow accepts the six drawing counts only as a complete set alongside the original thirteen. Stack counts measure sampled activity and do not give invocation counts or elapsed times.

The workflow verifies the exact 13-file allowlist before and after the normal Chromium check. A deployment also fetches those files from the Pages URL and compares the package digest to the tested copy. `Pages integrity = 1` indicates a match.
