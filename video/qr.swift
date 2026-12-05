// Writes a QR code PNG, one pixel per module, using Core Image (no extra packages).
// Usage: swift video/qr.swift <text> <out.png>
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
let filter = CIFilter(name: "CIQRCodeGenerator")!
filter.setValue(args[1].data(using: .utf8), forKey: "inputMessage")
filter.setValue("M", forKey: "inputCorrectionLevel")
let image = filter.outputImage!
let context = CIContext()
let cg = context.createCGImage(image, from: image.extent)!
let url = URL(fileURLWithPath: args[2]) as CFURL
let dest = CGImageDestinationCreateWithURL(url, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, cg, nil)
CGImageDestinationFinalize(dest)
print("\(cg.width)x\(cg.height)")
