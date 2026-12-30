import SwiftUI

/// Connects chat to Todoist with a personal API token, kept in this phone's Keychain.
struct TodoistSettingsSection: View {
    private static let tokenPage = URL(string: "https://app.todoist.com/app/settings/integrations")!

    @State private var connected = KeychainStore.hasTodoistToken
    @State private var token = ""
    @State private var saveFailed = false

    var body: some View {
        Section {
            if connected {
                HStack {
                    Text("Connected")
                    Spacer()
                    Button("Disconnect", role: .destructive) { save("") }
                }
            } else {
                SecureField("API token", text: $token)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .onSubmit(connect)
                Button("Connect", action: connect)
                    .disabled(trimmedToken.isEmpty)
                Link("Get a token", destination: Self.tokenPage)
            }
        } header: {
            Text("Todoist")
        } footer: {
            if saveFailed {
                Text("The token could not be saved. Try again.")
            } else if !connected, !trimmedToken.isEmpty {
                // The field is masked, so show enough to tell the paste worked.
                Text("\(trimmedToken.count) characters, starts with \(String(trimmedToken.prefix(4)))")
            }
        }
    }

    private var trimmedToken: String {
        token.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func connect() {
        guard !trimmedToken.isEmpty else { return }
        save(trimmedToken)
    }

    private func save(_ value: String) {
        do {
            try KeychainStore.saveTodoistToken(value)
            saveFailed = false
            token = ""
            HapticFeedback.success()
        } catch {
            saveFailed = true
            HapticFeedback.error()
        }
        connected = KeychainStore.hasTodoistToken
    }
}
