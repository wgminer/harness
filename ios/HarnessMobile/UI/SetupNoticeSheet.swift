import SwiftUI

struct SetupNoticeSheet: View {
    @ObservedObject var app: AppModel
    let onConfigure: () -> Void

    var body: some View {
        NavigationStack {
            // The one action sits in the body, in thumb reach, not in the nav bar's cancel corner.
            VStack(alignment: .leading, spacing: 24) {
                Text("Chat needs the OpenAI key from Harness on your Mac. Scanning its sync QR code brings the key over and backs up this phone.")
                    .font(.body)
                    .foregroundStyle(HarnessPalette.textMuted)
                    .fixedSize(horizontal: false, vertical: true)

                Spacer(minLength: 0)

                Button {
                    onConfigure()
                } label: {
                    Text("Scan QR code")
                        .font(.body.weight(.medium))
                        .foregroundStyle(HarnessPalette.textStrong)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(Capsule().fill(HarnessPalette.primaryFill))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(HarnessPalette.background.ignoresSafeArea())
            .navigationTitle("Connect to your Mac")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Not now") {
                        app.dismissSetupNotice()
                    }
                    .foregroundStyle(HarnessPalette.textMuted)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(HarnessPalette.background)
    }
}

#Preview {
    SetupNoticeSheet(app: PreviewSupport.emptyApp()) {}
}
