import SwiftUI
import UIKit

extension View {
    /// Put inside a scroll view's content. Fires once when a pull down from the top goes well past
    /// pull to refresh. `isPulling` is true while the finger is down on such a pull.
    func onLongPull(isPulling: Binding<Bool>, perform action: @escaping () -> Void) -> some View {
        background(LongPullObserver(isPulling: isPulling, action: action))
    }
}

/// How far a finger has pulled a scroll view that is already at its top.
struct LongPullTracker {
    /// Finger travel in points; pull to refresh takes over well before this.
    static let threshold: CGFloat = 230

    private var startedAt: CGFloat?
    private var hasFired = false

    var isPulling: Bool { startedAt != nil }

    /// Returns true once per drag, when the pull passes the threshold.
    mutating func update(fingerY: CGFloat, isPastTop: Bool) -> Bool {
        guard isPastTop else {
            startedAt = nil
            return false
        }
        let start = startedAt ?? fingerY
        startedAt = start
        guard !hasFired, fingerY - start >= Self.threshold else { return false }
        hasFired = true
        return true
    }

    mutating func end() {
        self = LongPullTracker()
    }
}

/// Listens to the scroll view's own pan: a SwiftUI drag cannot tell where the scroll started,
/// and the scroll position APIs that can need iOS 18.
private struct LongPullObserver: UIViewRepresentable {
    @Binding var isPulling: Bool
    let action: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> ObserverView {
        let view = ObserverView()
        view.isUserInteractionEnabled = false
        view.onScrollView = { [coordinator = context.coordinator] in coordinator.attach(to: $0) }
        return view
    }

    func updateUIView(_ view: ObserverView, context: Context) {
        context.coordinator.onLongPull = action
        context.coordinator.onPullingChange = { isPulling = $0 }
    }

    static func dismantleUIView(_ view: ObserverView, coordinator: Coordinator) {
        coordinator.detach()
    }

    final class ObserverView: UIView {
        var onScrollView: ((UIScrollView) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            var ancestor = superview
            while let view = ancestor, !(view is UIScrollView) { ancestor = view.superview }
            if let scrollView = ancestor as? UIScrollView { onScrollView?(scrollView) }
        }
    }

    @MainActor
    final class Coordinator: NSObject {
        var onLongPull: () -> Void = {}
        var onPullingChange: (Bool) -> Void = { _ in }
        private weak var scrollView: UIScrollView?
        private var tracker = LongPullTracker()

        func attach(to scrollView: UIScrollView) {
            guard scrollView !== self.scrollView else { return }
            detach()
            self.scrollView = scrollView
            scrollView.panGestureRecognizer.addTarget(self, action: #selector(panned))
        }

        func detach() {
            scrollView?.panGestureRecognizer.removeTarget(self, action: #selector(panned))
            scrollView = nil
        }

        @objc private func panned(_ pan: UIPanGestureRecognizer) {
            guard let scrollView else { return }
            let wasPulling = tracker.isPulling
            var fired = false
            switch pan.state {
            case .began, .changed:
                fired = tracker.update(
                    fingerY: pan.translation(in: nil).y,
                    isPastTop: scrollView.contentOffset.y < -scrollView.adjustedContentInset.top
                )
            default:
                tracker.end()
            }
            if fired { onLongPull() }
            if tracker.isPulling != wasPulling { onPullingChange(tracker.isPulling) }
        }
    }
}
