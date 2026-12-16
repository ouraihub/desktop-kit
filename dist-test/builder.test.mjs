import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CargoProject } from '../dist/cargo.mjs';
import { loadConfig } from '../dist/config.mjs';
import { ConsoleLogger } from '../dist/core/logger.mjs';
import { hostPlatform, PLATFORM_SPECS } from '../dist/platform.mjs';
import { ReleaseBuilder } from '../dist/release/builder.mjs';
import { CandidateStore } from '../dist/release/candidate.mjs';
import { WindowsPackager } from '../dist/release/windows.mjs';
import { VersionCheck } from '../dist/version.mjs';
import { makeApp, write } from "./fixture.mjs";
for (const succeeds of [true, false]) {
    test(`isolated target is ${succeeds ? 'cleaned after verified packaging' : 'kept when packaging fails'}`, (t) => {
        const platform = hostPlatform();
        const { repo, app } = makeApp({ desktopKit: { platforms: [platform], portable: { format: 'exe' } } });
        t.after(() => rmSync(repo, { recursive: true, force: true }));
        const config = loadConfig(app);
        write(path.join(config.tauriDir, 'Cargo.toml'), '[package]\nversion = "1.2.3"\n');
        if (platform === 'macos')
            write(path.join(config.tauriDir, 'icons', 'icon.icns'));
        const dev = write(path.join(config.tauriDir, 'target', 'debug', 'deps', 'development.rlib'));
        const library = write(path.join(app, 'dist', 'Fixture', 'data', 'library.db'), 'notebook');
        const spec = PLATFORM_SPECS[platform];
        const runner = {
            capture: () => process.env['GITHUB_SHA'] ?? 'a'.repeat(40),
            run(command) {
                if (command.args[1] !== 'tauri')
                    return;
                const target = command.env?.['CARGO_TARGET_DIR'] ?? path.join(config.tauriDir, 'target');
                const release = path.join(target, spec.triple, 'release');
                write(path.join(release, 'deps', 'intermediate.rlib'));
                if (!succeeds)
                    return;
                write(path.join(release, 'Fixture.exe'));
                const extensions = { nsis: '-setup.exe', dmg: '.dmg', deb: '.deb', appimage: '.AppImage' };
                for (const kind of spec.bundles)
                    write(path.join(release, 'bundle', kind, `Fixture_1.2.3_x64${extensions[kind]}`));
            },
        };
        const cargo = new CargoProject(config, runner);
        const candidates = new CandidateStore('Fixture', 'exe');
        const windows = new WindowsPackager(runner);
        const builder = new ReleaseBuilder(config, cargo, new VersionCheck(config, cargo), runner, runner, candidates, windows, new ConsoleLogger('test', 'error'));
        const target = path.join(app, 'target');
        if (succeeds) {
            const manifest = builder.build({ skipVerify: false, cleanAfter: true });
            assert.deepEqual(candidates.verify(path.join(app, 'dist', `candidate-${platform}`)), manifest);
            assert.deepEqual(readdirSync(target), []);
        }
        else {
            assert.throws(() => builder.build({ skipVerify: false, cleanAfter: true }), /expected exactly one fresh/i);
            assert.ok(readdirSync(target, { recursive: true, encoding: 'utf8' }).some((file) => file.endsWith('intermediate.rlib')));
        }
        assert.ok(existsSync(dev));
        assert.equal(readFileSync(library, 'utf8'), 'notebook');
    });
}
