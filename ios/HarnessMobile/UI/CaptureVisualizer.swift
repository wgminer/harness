import SwiftUI
import UIKit

/// The circle on the capture home. Idle it is the record button; recording, the waveform
/// takes its place on screen.
enum CaptureRing {
    static let radius: CGFloat = 78
    static let lineWidth: CGFloat = 3.5

    /// Offset from the safe-area center to the physical screen center.
    static func centerShift(_ insets: EdgeInsets) -> CGFloat {
        (insets.bottom - insets.top) / 2
    }
}

/// The recording visual: mirrored bars where the voice enters at the center and travels outward.
struct CaptureVisualizer: View {
    let recorder: AudioRecorder

    var body: some View {
        VoiceBarsWaveform(recorder: recorder, color: HarnessPalette.textStrong)
            .frame(height: 220)
            .padding(.horizontal, 20)
    }
}

/// Bar history and its layout, kept apart from UIKit so it can be tested.
struct VoiceBarsModel {
    /// Newest first: index 0 is the center bar, the last index the outermost pair.
    private(set) var history: [CGFloat]

    init(halfCount: Int) {
        history = Array(repeating: 0, count: max(halfCount, 1))
    }

    var halfCount: Int { history.count }

    mutating func push(_ level: CGFloat) {
        history.removeLast()
        history.insert(min(max(level, 0), 1), at: 0)
    }

    mutating func clear() {
        for i in history.indices { history[i] = 0 }
    }

    /// Edges taper to dots so the shape reads as one envelope, like a spindle.
    static func taper(_ distance: CGFloat) -> CGFloat {
        let d = min(max(distance, 0), 1)
        return pow(1 - d * d, 1.4)
    }

    /// Height of the bar `index` steps out from the center, as a fraction of full height.
    func height(at index: Int) -> CGFloat {
        guard history.indices.contains(index) else { return 0 }
        let distance = halfCount > 1 ? CGFloat(index) / CGFloat(halfCount - 1) : 0
        return history[index] * Self.taper(distance)
    }
}

/// One CAShapeLayer rebuilt per frame: the render server rasterizes the bars, so no backing
/// store is redrawn on the CPU, and nothing in SwiftUI changes on meter ticks.
final class VoiceBarsView: UIView {
    weak var meterSource: AudioRecorder?
    var color: UIColor = .label {
        didSet { applyColor() }
    }

    var barWidth: CGFloat = 3
    var gap: CGFloat = 3.5
    /// Time for one step outward. ~30 bars at this pace means a word stays on screen about a second.
    var pushInterval: TimeInterval = 0.034

    private let shape = CAShapeLayer()
    private var model = VoiceBarsModel(halfCount: 1)
    private var displayLink: CADisplayLink?
    private var lastPushAt: TimeInterval = 0
    private var drewIdle = false
    private var jitterSeed: UInt64 = 0x9E37_79B9_7F4A_7C15

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        shape.actions = ["path": NSNull(), "fillColor": NSNull()]
        layer.addSublayer(shape)
        isAccessibilityElement = true
        accessibilityLabel = "Live audio level"
        accessibilityTraits = .updatesFrequently
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: VoiceBarsView, _) in
            view.applyColor()
        }
        applyColor()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        displayLink?.invalidate()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        shape.frame = bounds
        let pitch = barWidth + gap
        let total = max(Int((bounds.width + gap) / pitch), 1)
        // Odd count so one bar sits exactly on the center line.
        let half = (total - 1) / 2 + 1
        if half != model.halfCount {
            model = VoiceBarsModel(halfCount: half)
        }
        rebuildPath()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil {
            startDisplayLink()
        } else {
            displayLink?.invalidate()
            displayLink = nil
        }
    }

    private func startDisplayLink() {
        guard displayLink == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        // 60 is plenty for bars stepping every ~34 ms; ProMotion's 120 would double the work.
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    @objc private func tick(_ link: CADisplayLink) {
        MainActor.assumeIsolated {
            let level = meterSource?.currentVoiceLevel ?? 0
            let now = link.timestamp

            if UIAccessibility.isReduceMotionEnabled {
                // No travel: every bar shows the live level under the taper.
                for _ in 0 ..< model.halfCount { model.push(level) }
            } else {
                // The link stops while locked; on return, start from rest instead of
                // replaying a burst of stale steps.
                if now - lastPushAt > 0.5 {
                    model.clear()
                    lastPushAt = now
                }
                while now - lastPushAt >= pushInterval {
                    lastPushAt += pushInterval
                    model.push(level * nextJitter())
                }
            }

            let idle = model.history.allSatisfy { $0 < 0.002 }
            if idle && drewIdle { return }
            drewIdle = idle
            rebuildPath()
            updateAccessibilityValue(level)
        }
    }

    /// Slight per-step variation so sustained vowels read as texture, not a flat block.
    private func nextJitter() -> CGFloat {
        jitterSeed = jitterSeed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        let unit = CGFloat(jitterSeed >> 40) / CGFloat(1 << 24)
        return 0.82 + 0.18 * unit
    }

    private func rebuildPath() {
        let size = bounds.size
        guard size.width > 0, size.height > 0 else { return }
        let pitch = barWidth + gap
        let midX = size.width / 2
        let midY = size.height / 2
        // At rest every bar is a square dot.
        let minHeight = barWidth
        let path = CGMutablePath()
        for index in 0 ..< model.halfCount {
            let h = max(minHeight, model.height(at: index) * size.height)
            let offset = CGFloat(index) * pitch
            let y = midY - h / 2
            path.addRect(CGRect(x: midX + offset - barWidth / 2, y: y, width: barWidth, height: h))
            if index > 0 {
                path.addRect(CGRect(x: midX - offset - barWidth / 2, y: y, width: barWidth, height: h))
            }
        }
        shape.path = path
    }

    private func applyColor() {
        shape.fillColor = color.resolvedColor(with: traitCollection).cgColor
    }

    private func updateAccessibilityValue(_ level: CGFloat) {
        let description: String
        if level < 0.03 {
            description = "Silent"
        } else if level < 0.35 {
            description = "Quiet"
        } else if level < 0.7 {
            description = "Moderate"
        } else {
            description = "Loud"
        }
        if accessibilityValue != description {
            accessibilityValue = description
        }
    }
}

/// SwiftUI host; the view samples the recorder itself, so no meter state flows through SwiftUI.
struct VoiceBarsWaveform: UIViewRepresentable {
    let recorder: AudioRecorder
    var color: Color = .white

    func makeUIView(context: Context) -> VoiceBarsView {
        VoiceBarsView()
    }

    func updateUIView(_ view: VoiceBarsView, context: Context) {
        view.meterSource = recorder
        view.color = UIColor(color)
    }
}
