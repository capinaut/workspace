# Vendored protocol files

`tools.json` and `error.json` are copied unchanged from the Capinaut Data Provider Protocol's
`bundled/` folder (protocol 0.1.0, `capinaut/protocol` commit `ba42bab`). The gateway serves these
exact tool definitions in `tools/list`.

To update: copy the new files from `capinaut/protocol/bundled/`. CI compares them with the
protocol repository's `main` (`cmp`), so drift fails the build.
