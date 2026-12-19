# Native FujiNet samples

Build both samples for the `colecovision-fujinet` target. In the Amy Studio debugger, inspect the named variables after the ROM has run.

| Sample | FujiNet test setting | Expected result |
| --- | --- | --- |
| `device-probe.alexis` | Off, then Presence only | `Detected` is 0 with the device off and 1 with it enabled. |
| `network-read.alexis` | TCP loopback | `Opened` becomes 1. The FujiNet transaction trace shows OPEN followed by READ. |

```powershell
node tools/amyc.mjs studio/examples-src/fujinet-device-probe.alexis --target colecovision-fujinet --output device-probe.rom
node tools/amyc.mjs studio/examples-src/fujinet-network-read.alexis --target colecovision-fujinet --output network-read.rom
```
