# Maintainer notes

Where the packages in this repository are used, and how the repository came together. For changing the format and releasing, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Where the packages are used

| Project                                                                     | Uses                                  |
| --------------------------------------------------------------------------- | ------------------------------------- |
| [Smartbook reader](https://github.com/SuperTost100/politost-smartbook)      | Keeps a copy of content-core          |
| [Smart Builder](https://github.com/SuperTost100/politost-smartbook-builder) | Pins the content-core release tarball |
| [Pyxis](https://github.com/SuperTost100/politost-pyxis)                     | Vendors content-core                  |
| PoliTost platform                                                           | Vendors ptsb-pack                     |

## History

Until October 2026 this was three repositories. This one was called `politost-content-core`, and GitHub redirects the old name. `politost-content-format` and `politost-ptsb-pack` were merged into it with their history. Their old commits sit behind the import merges, so `git log -- spec` does not reach them. Use `git log 21dfcac^2` (content-format) and `git log eb7e5e6^2` (ptsb-pack).
