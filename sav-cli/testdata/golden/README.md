# Save index golden fixtures

`TestBuildGoldenWorlds` constructs synthetic `Level.sav` and player saves in a temporary directory. Fixture names, IDs, coordinates and timestamps are invented.

| Golden | Coverage |
| --- | --- |
| `empty-world.json` | A valid world containing empty guild, base, character and container maps. |
| `multiple-guilds-and-bases.json` | Two guilds, three bases, two world players and their inventory containers. Tests world order, guild membership, guild-to-base relationships and player container ownership. |
| `corrupt-player-save.json` | A truncated player save between two healthy saves. The world still indexes all three players, the guild and the base. Both healthy saves claim their inventory containers, the failed player's container retains its world ownership, and the filename appears in a single warning. |

All scenarios use legacy GVAS property tags with a synthetic Unreal Engine 5.1 header. The first two use single-zlib `PlZ1` envelopes. The populated legacy scenario exercises the legacy guild layout. The corrupt-player scenario exercises a 1.0-style guild payload with roles and permissions inside a `CNK` envelope with double-zlib `PlZ2` compression. Healthy player saves use a `PlZ1` envelope and include the friendship map and inventory properties.

The expected JSON preserves output order, relative manifest paths and byte sizes. The test substitutes fixed values for the absolute source path, generation time, elapsed time, manifest fingerprint and file modification times.

From `sav-cli`, run `go test ./internal/indexer -run '^TestBuildGoldenWorlds$' -count=1`. Set `PAL_UPDATE_GOLDENS=1` in the test process environment to regenerate the expected JSON, then review the diff and rerun with that variable unset.
