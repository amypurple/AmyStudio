# Console decode timing estimates

Studio's picture compression comparison shows estimated Z80 cycles for
direct VRAM, RAM decode, and RAM decode plus OS7 upload. The estimate
uses the encoded stream rather than its length or browser unpack time.
The upload path displays the reusable staging-buffer size.

Models cover the 18 integrated compressed formats and the three
additional AMYZ decoder variants. The picture picker shows estimates
for the codec and stream it actually builds. Unsupported streams,
including tables outside 1 to 6,144 decoded bytes, keep their normal
compression results without a console estimate.

The reference is GearColeco NTSC with ColecoVision SGM RAM, realistic
VDP timing, and display and NMI disabled. Some RAM paths use benchmark
adapters rather than built-in Amy commands. These figures are not
physical hardware, active-display, native ADAM, or MegaCart measurements.
