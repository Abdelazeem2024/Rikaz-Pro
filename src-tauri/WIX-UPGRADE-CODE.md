# The MSI upgrade code is pinned, and here is exactly why this value

`bundle.windows.wix.upgradeCode` in `tauri.conf.json` is:

    86a4f37d-2b9d-53df-b380-f4cc54a3893f

⚠️ `c785eca9-1c3e-54e1-8381-d3479427c417` (mentioned below) is the code Tauri
WOULD derive for the name "Rikaz Pro" — it is **NOT** the shipped value and
must never be put in `tauri.conf.json`; using it would install side-by-side
instead of upgrading Rosetta ERP 1.0.0 in place.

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

## What must not change

- This UpgradeCode never changes again.
- `productName`, `identifier` and the app data path stay as they are.

## Not covered by this file

- The NSIS installer is a separate mechanism with its own identity; the shop runs the MSI, and the MSI is the
  deliverable.
- The major-upgrade path (Upgrade table, WIX_UPGRADE_DETECTED, RemoveExistingProducts) was measured on the shipped
  1.0.0 artefact, not on a build from this tree.
- Whether the shop's licence record survives is N-09, not this file: 1.0.0 stores its data in Roaming and this
  build reads Local.
