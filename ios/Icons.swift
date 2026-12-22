// Run from repository root with swift ios/Icons.swift to package the public Mew mark.
import AppKit

let catalog = URL(fileURLWithPath: "ios/Mew/Assets.xcassets/AppIcon.appiconset")
let mark = NSImage(contentsOfFile: "ui/mark.png")!.cgImage(
  forProposedRect: nil, context: nil, hints: nil)!
for (appearance, rgb) in [("light", 0xf5f6fa), ("dark", 0x0e1018)] {
  let context = CGContext(
    data: nil, width: 1024, height: 1024, bitsPerComponent: 8,
    bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  func channel(_ shift: Int) -> CGFloat { CGFloat((rgb >> shift) & 255) / 255 }
  context.setFillColor(red: channel(16), green: channel(8), blue: channel(0), alpha: 1)
  context.fill(CGRect(x: 0, y: 0, width: 1024, height: 1024))
  context.interpolationQuality = .high
  let height = 680 * CGFloat(mark.height) / CGFloat(mark.width)
  context.draw(mark, in: CGRect(x: 172, y: 512 - height / 2, width: 680, height: height))
  let bitmap = NSBitmapImageRep(cgImage: context.makeImage()!)
  try bitmap.representation(using: .png, properties: [:])!.write(
    to: catalog.appending(path: "icon-\(appearance).png"))
}
