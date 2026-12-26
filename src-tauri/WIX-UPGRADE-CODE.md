# The MSI upgrade code is pinned, and here is exactly why this value

`bundle.windows.wix.upgradeCode` in `tauri.conf.json` is:

    86a4f37d-2b9d-53df-b380-f4cc54a3893f

⚠️ `c785eca9-1c3e-54e1-8381-d3479427c417` (mentioned below) is the code Tauri
derives for the name "Rikaz Pro" — and, verified 2026-12-26 by parsing the
shipped MSI, it **is** the UpgradeCode of the shipped Rikaz Pro 1.1.0
(ProductCode `{ABEC742D-E4A4-4535-B85C-3C74D8CA8C91}`). It must never be put
in `tauri.conf.json` as `upgradeCode`; using it as the primary code would
install side-by-side instead of upgrading Rosetta ERP 1.0.0 in place. Its
only place in this tree is the legacy-removal fragment below.

JSON has no comments, so the derivation lives here.

## What it is

Windows identifies an installed MSI product by its UpgradeCode. Two installers with the same UpgradeCode and a
MajorUpgrade element replace each other in place. Two with different UpgradeCodes install side by side, and a shop
ends up with two programs and one of them holding the data.

## Where the pinned value comes from

**Not a derivation. It is the UpgradeCode read out of the shipped 1.0.0 MSI itself:**

    ProductName    Rosetta ERP
    ProductVersion 1.0.0
    ProductCode    {F2DCB0B0-B3B6-43FE-BF91-FE3A0E403876}
    UpgradeCode    {86A4F37D-2B9D-53DF-B380-F4CC54A3893F}

so `tauri.conf.json` carries `86a4f37d-2b9d-53df-b380-f4cc54a3893f`. The shipped value happens to equal
`uuid5(NAMESPACE_DNS, "Rosetta ERP.exe.app.x64")`, which is Tauri's derivation for that product name - that is a
confirmation of the mechanism, not the source of the number.

The tree derives `c785eca9-1c3e-54e1-8381-d3479427c417` for `Rikaz Pro`, which is a different code. Left to derive,
this build would install beside the shop's installation instead of over it.

## The second family: Rikaz Pro 1.1.0 (removed by fragment since 1.3.24)

Rikaz Pro 1.1.0 shipped with the derived code above, the same
`rosetta-erp.exe`, and the same `rosetta.db` data. With only the pinned
primary code, this build upgrades Rosetta ERP 1.0.0 in place but installs
side-by-side over Rikaz Pro 1.1.0 — same folder and exe, the old product
still registered, and uninstalling the old entry could remove the shared
exe from under the new install.

`src-tauri/windows/fragments/legacy-upgrade.wxs`, wired through
`bundle.windows.wix.fragmentPaths` + `componentRefs` in both
`tauri.conf.json` and `tauri.light.conf.json` (the full overlay inherits
the base), adds an `Upgrade` row for the `c785…` family
(`Minimum 0.0.0`, `Maximum` = current version excluded, property
`RIKAZ110_UPGRADE_DETECTED`). The `RemoveExistingProducts` action already
scheduled by Tauri's `MajorUpgrade` then removes 1.1.0 during install.
The fragment's marker component is the linkage anchor — referencing it
links the whole fragment; an unreferenced Upgrade-only fragment could be
dropped by the linker silently. `tests/rikaz1324` guards both codes, the
fragment, and both configs, and forces the fragment `Maximum` to track
`APP_VERSION` on every bump.

## What must not change

- This UpgradeCode never changes again.
- The legacy fragment stays until no 1.1.0 install can remain in the field.
- `productName`, `identifier` and the app data path stay as they are.

## Not covered by this file

- The NSIS installer is a separate mechanism with its own identity; the shop runs the MSI, and the MSI is the
  deliverable.
- The major-upgrade path (Upgrade table, WIX_UPGRADE_DETECTED, RemoveExistingProducts) was measured on the shipped
  1.0.0 artefact, not on a build from this tree.
- Whether the shop's licence record survives is N-09, not this file: 1.0.0 stores its data in Roaming and this
  build reads Local.
