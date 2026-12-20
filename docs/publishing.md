# Publishing Locker

## GitHub releases (Linux and Windows)

`.github/workflows/release.yml` builds everything on GitHub's machines: the AppImage and the snap on Ubuntu,
the installer on Windows. To publish a new version:

1. Change `version` in `applications/electron/package.json`.
2. Commit, then tag and push:

   ```sh
   git tag -a v0.0.2-beta -m "locker v0.0.2-beta"
   git push origin main v0.0.2-beta
   ```

3. The workflow creates the release (as a pre-release) and attaches `Locker-<version>-x86_64.AppImage`,
   `locker-ide_<version>_amd64.snap` and `Locker-Setup-<version>-x64.exe`. Edit the notes on GitHub afterwards.

To only try a build, push a branch named `build/<anything>` or press **Run workflow** on the Actions tab.
The files are on the run's page for a week.

The Windows installer is not code-signed (that costs money), so Windows shows "Windows protected your PC".
People click **More info**, then **Run anyway**.

## Snap Store

The snap uses classic confinement: an IDE has to run your own compilers, terminals, git, Godot and Java,
which a strictly confined snap cannot. The store has to approve that once.

The snap is called `locker-ide` (the store keeps the name `locker` reserved). It takes its name from
`executableName` in `applications/electron/electron-builder.yml`. Done so far (2026-12-20): the name is
registered to the `sahilchess` account, revision 1 (0.0.1-beta) is uploaded to the beta channel and waits
for classic approval.

The steps, for reference:

1. Make an account at <https://snapcraft.io> (Ubuntu One).
2. `sudo snap install snapcraft --classic`, then `snapcraft login`.
3. `snapcraft register locker-ide`.
4. Upload by hand: `snapcraft upload --release=beta locker-ide_0.0.1-beta_amd64.snap`.
   The store holds it ("will need manual review") until classic is approved.
5. Ask for classic: a new topic in the **classic-confinement** category of
   <https://forum.snapcraft.io/c/store-requests/classic-confinement/26>. Say it is an IDE that runs the user's
   toolchains (compilers, git, Godot, Java, terminals), like the `code` snap, and give the revision number.
   Approval usually takes a few days to two weeks. Then people install it with
   `sudo snap install locker-ide --beta --classic`.
6. Let the workflow publish later versions:
   `snapcraft export-login --snaps=locker-ide --channels=beta,edge --acls=package_upload -` and save the output
   as a repository secret named `SNAPCRAFT_STORE_CREDENTIALS` (Settings → Secrets and variables → Actions).
