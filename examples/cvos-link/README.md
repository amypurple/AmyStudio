# ColecoVision CVOS Link UART

The CVOS Link module exposes a 16550 UART at ports $10–$17. These examples target ColecoVision with the optional `cvos-link-uart` hardware. Set `"hardware": ["cvos-link-uart"]` inside the project manifest's `target` object, or use the CLI.

```powershell
node tools/amyc.mjs studio/examples-src/cvos-link-uart-echo.alexis --hardware cvos-link-uart --output uart-echo.rom
node tools/amyc.mjs studio/examples-src/cvos-link-uart-packet-receiver.alexis --hardware cvos-link-uart --output uart-packet-receiver.rom
node tools/amyc.mjs studio/examples-src/cvos-link-uart-probe.alexis --hardware cvos-link-uart --output uart-probe.rom
node tools/amyc.mjs studio/examples-src/cvos-link-uart-loopback.alexis --hardware cvos-link-uart --output uart-loopback.rom
```

`serial init divisor 12` configures 8N1, clears the FIFOs and disables UART interrupts. Use a divisor appropriate to the board clock and set the same line rate at the peer. A 3.58 MHz UART clock divided by 16 and by 12 gives about 18.6 kbit/s. The modified ADAMEm SDL emulator ignores the divisor.

- **Byte echo** returns each received byte when the transmitter is ready. It holds one byte pending in RAM.
- **Frame receiver** accepts a sync byte of $A5, a length of 1–8, the payload and the XOR of the length and payload bytes. It replies with $06 for a valid frame or $15 for a bad length or checksum. For example, `A5 02 41 42 01` receives `06`. Send one frame at a time and wait for the reply. The example has no retransmission or mid-frame timeout.
- **UART probe** (`uart-probe.alexis`) records presence, carrier and read/write readiness in RAM.
- **UART loopback** (`uart-loopback.alexis`) sends $A5 and expects the same byte back. Watch `Result` in the debugger. It records 1 for success, 2 for absent hardware, 3 for timeout and 4 for a wrong byte.

The *CVOS v0.13 Reference Manual*, section 5, calls this the **Serial Link Driver** and names the expansion selections `NET UART` and `NET BB`. In Amy Studio **Test & Debug**, the **CVOS Link UART** selector offers **Off**, **Disconnected** and **Loopback** with the rebuilt GearColeco WebAssembly core. Loopback returns each transmitted byte directly to the UART receive FIFO. The test model runs at byte granularity and does not emulate baud timing, interrupts or the $18 bit-bang latch. Run `node tools/test-gearcoleco-cvos-uart.mjs` to check the two samples in all three profiles.

Each loop checks readiness before reading or writing. A game can do its frame work between these checks, provided it services the UART often enough for the configured baud rate and FIFO. `serial present` checks for a non-$FF line-status register. The modified ADAMEm SDL reports carrier even when its TCP peer is absent. A protocol-level reply confirms that the peer is responding.

CVOS Link also exposes a bit-bang latch at $18. Bit 0 writes TX and bit 1 reads RX. The modified emulator expects 9600 baud 8N1 with timing measured in Z80 cycles. This backend requires its own measured byte routines and interrupt contract. The UART recipes use the hardware UART and their frame format is independent of CVOS SEND/RECV framing.
