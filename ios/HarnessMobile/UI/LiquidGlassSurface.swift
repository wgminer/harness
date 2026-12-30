import SwiftUI
import UIKit

/// Surface of the docked chat input: desktop chat input box (page-dark fill, hairline edge)
/// with a light blur so scrolled content reads as underneath.
private struct ChatInputSurface: ViewModifier {
    let keyboardUp: Bool

    /// The bottom corners follow the phone's only while they sit in them.
    private var bottomRadius: CGFloat { keyboardUp ? HarnessCorners.card : HarnessCorners.dock }

    func body(content: Content) -> some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: HarnessCorners.card,
            bottomLeadingRadius: bottomRadius,
            bottomTrailingRadius: bottomRadius,
            topTrailingRadius: HarnessCorners.card,
            style: .continuous
        )
        content
            .background {
                shape
                    .fill(.ultraThinMaterial)
                    .overlay { shape.fill(HarnessPalette.surface.opacity(0.88)) }
                    .overlay { shape.strokeBorder(HarnessPalette.hairline, lineWidth: 1) }
                    .shadow(color: .black.opacity(0.35), radius: 12, y: -6)
            }
            .contentShape(shape)
    }
}

/// Sits the chat input in the bottom corners of the phone: the same gap below as at the sides,
/// which takes it past the safe area and down around the home indicator. Above the keyboard the
/// safe area already ends at the keys.
private struct ChatInputDock: ViewModifier {
    let keyboardUp: Bool

    private var homeIndicatorInset: CGFloat {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.first?.keyWindow?.safeAreaInsets.bottom ?? 0
    }

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, HarnessCorners.edgeInset)
            .padding(.bottom, HarnessCorners.edgeInset - (keyboardUp ? 0 : homeIndicatorInset))
            .animation(.easeOut(duration: 0.25), value: keyboardUp)
    }
}

extension View {
    func chatInputSurface(keyboardUp: Bool) -> some View { modifier(ChatInputSurface(keyboardUp: keyboardUp)) }

    func chatInputDocked(keyboardUp: Bool) -> some View { modifier(ChatInputDock(keyboardUp: keyboardUp)) }
}
