import SwiftUI

@main
struct MewApp: App {
  @State private var home = Home()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      ZStack {
        if !home.loaded {
          if let problem = home.problem {
            Button(problem) { home.restore() }
          } else {
            ProgressView()
          }
        } else if home.session == nil {
          Welcome(home: home)
        } else {
          Workspace(home: home)
        }
      }
      .tint(.indigo)
      .task {
        home.restore()
        #if DEBUG
          if CommandLine.arguments.contains("-exercise") { await home.exercise() }
        #endif
      }
      .task(id: phase == .active ? home.session?.file : nil) {
        while phase == .active && home.session != nil && !Task.isCancelled {
          await home.refresh()
          try? await Task.sleep(
            for: .seconds(home.timeline.runs.contains(where: \.active) ? 2 : 12))
        }
      }
    }
  }
}

struct Welcome: View {
  let home: Home
  @State private var attempt: Task<Void, Never>?
  var body: some View {
    ViewThatFits(in: .vertical) {
      content
      ScrollView { content }
    }
  }

  var content: some View {
    VStack(spacing: 18) {
      Image("Mark").resizable().scaledToFit().frame(width: 88, height: 88).accessibilityHidden(true)
      Text("Mew").font(.largeTitle.bold())
      if let pair = home.pairing {
        Text("Confirm this code on app.nuanced.dev")
        Text(pair.code).font(.title.monospaced()).textSelection(.enabled)
        if !home.cloud.fixture {
          Link("Open Nuanced", destination: pair.url).buttonStyle(.borderedProminent)
        }
        ProgressView("Waiting for approval")
      } else if !home.busy {
        Text("Work on your projects in the cloud.").foregroundStyle(.secondary)
        Button("Sign in to Nuanced") { attempt = Task { await home.pair() } }
          .buttonStyle(.borderedProminent).controlSize(.large)
      }
      if home.busy { Button("Cancel") { attempt?.cancel() } }
      if let problem = home.problem { Text(problem) }
    }.multilineTextAlignment(.center).padding()
  }
}

struct Workspace: View {
  @Bindable var home: Home
  @Environment(\.horizontalSizeClass) var width
  @State private var menu = false
  @State private var afterMenu: (() -> Void)?
  func navigate(_ action: @escaping () -> Void) {
    if menu {
      afterMenu = action
      menu = false
    } else {
      action()
    }
  }
  @State private var writing = false
  @State private var project = false
  @State private var signingOut = false
  @State private var repo = ""
  @State private var jump: String?
  @FocusState private var focused: Bool

  var body: some View {
    Group {
      if width == .regular {
        NavigationSplitView {
          sidebar
        } detail: {
          NavigationStack { feed }
        }
        .navigationSplitViewStyle(.balanced)
      } else {
        NavigationStack { feed }
          .sheet(
            isPresented: $menu,
            onDismiss: {
              afterMenu?()
              afterMenu = nil
            }
          ) { NavigationStack { sidebar } }
      }
    }
    .sheet(isPresented: $writing) { Writing() }
    .alert("Public GitHub project", isPresented: $project) {
      TextField("https://github.com/owner/repo", text: $repo).textInputAutocapitalization(.never)
        .autocorrectionDisabled()
      Button("Cancel", role: .cancel) {}
      Button("Use project") {
        home.timeline.project = repo.trimmingCharacters(in: .whitespacesAndNewlines)
        home.save()
      }
    }
    .confirmationDialog(
      "Clear this device’s session, draft and pending request?", isPresented: $signingOut,
      titleVisibility: .visible
    ) {
      Button("Sign out", role: .destructive) { home.logout() }
    }
  }

  var sidebar: some View {
    List {
      Button("Home", systemImage: "house") {
        menu = false
        jump = home.timeline.runs.last?.id
      }
      Section("Active Work") {
        let active = home.timeline.runs.filter(\.active)
        if active.isEmpty { Text("No active runs").foregroundStyle(.secondary) }
        ForEach(active) { run in
          Button(run.prompt) {
            jump = run.id
            menu = false
          }.lineLimit(2)
        }
      }
      Section("Projects") {
        ForEach(home.projects, id: \.self) { item in
          Button(
            item.shortName, systemImage: item == home.timeline.project ? "checkmark" : "folder"
          ) {
            home.timeline.project = item
            home.save()
            menu = false
          }
        }
        Button("Add project", systemImage: "plus") {
          navigate {
            repo = ""
            project = true
          }
        }
      }
      Button("Writing", systemImage: "doc.text") { navigate { writing = true } }
      Button("Sign out", role: .destructive) { navigate { signingOut = true } }.disabled(home.busy)
    }.navigationTitle("Mew")
  }

  var feed: some View {
    ScrollViewReader { reader in
      ScrollView {
        VStack(spacing: 28) {
          ForEach(home.timeline.runs) { run in
            Entry(run: run) {
              Task {
                await home.cancel(run.id)
                await home.refresh()
              }
            }
          }
        }.frame(maxWidth: 720).padding(.horizontal, 20).padding(.vertical)
          .frame(maxWidth: .infinity)
      }
      .overlay {
        if home.timeline.runs.isEmpty {
          ContentUnavailableView {
            Image("Mark").resizable().scaledToFit().frame(width: 56).accessibilityHidden(true)
            Text("What shall we work on?")
          } description: {
            Text("Each message starts a separate cloud run.")
          }
        }
      }
      .defaultScrollAnchor(.bottom)
      .scrollDismissesKeyboard(.interactively)
      .refreshable { await home.refresh() }
      .onChange(of: jump) { _, value in
        if let value {
          reader.scrollTo(value, anchor: .top)
          jump = nil
        }
      }
      .onChange(of: home.timeline.runs.last?.id) { _, id in
        if let id { reader.scrollTo(id, anchor: .bottom) }
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) { composer }
    .navigationTitle("Home").navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if width != .regular {
        ToolbarItem(placement: .topBarLeading) {
          Button("Navigation", systemImage: "sidebar.left") {
            focused = false
            menu = true
          }
        }
      }
      ToolbarItem(placement: .topBarTrailing) {
        if focused {
          Button("Done") { focused = false }
        } else {
          Button("Writing", systemImage: "square.and.pencil") { writing = true }
        }
      }
    }
    .onAppear {
      #if DEBUG
        if home.cloud.fixture && CommandLine.arguments.contains("-keyboard") { focused = true }
      #endif
    }
  }

  var composer: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let problem = home.problem {
        Button(problem) { Task { await home.refresh() } }.font(.footnote)
      }
      if !home.valid && !home.timeline.project.isEmpty {
        Text("Enter a public https://github.com/owner/repo URL.").font(.footnote)
      }
      if let item = home.timeline.pending {
        Text(item.project.shortName + " · " + item.prompt).lineLimit(3)
        HStack {
          Button("Retry submission") { submit() }
          Button("Dismiss", role: .destructive) {
            home.timeline.pending = nil
            home.problem = nil
            home.save()
          }
        }.disabled(home.busy)
      } else {
        TextField("Message Home", text: $home.timeline.draft, axis: .vertical)
          .lineLimit(1...6).focused($focused).padding(.vertical, 8)
          .onChange(of: home.timeline.draft) { if home.session != nil { home.save() } }
        HStack {
          Button {
            repo = home.timeline.project
            project = true
          } label: {
            Label(
              home.valid ? home.timeline.project.shortName : "Choose GitHub project",
              systemImage: "folder"
            )
            .font(.subheadline).lineLimit(1)
          }.foregroundStyle(.secondary)
          Spacer()
          Button("Send cloud run", systemImage: "arrow.up.circle.fill") { submit() }
            .labelStyle(.iconOnly).font(.largeTitle).frame(width: 44, height: 44)
            .disabled(
              !home.valid
                || home.timeline.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
    }.frame(maxWidth: 720).padding(.horizontal, 20).padding(.vertical, 8)
      .frame(maxWidth: .infinity).background(Color(uiColor: .systemBackground))
  }

  func submit() {
    focused = false
    Task {
      await home.send()
      await home.refresh()
    }
  }
}

extension String {
  var shortName: String { replacingOccurrences(of: "https://github.com/", with: "") }
}

struct Entry: View {
  let run: Run
  let cancel: () -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(run.prompt).padding(12).background(.quaternary, in: .rect(cornerRadius: 16))
        .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 28)
      HStack {
        Image("Mark").resizable().scaledToFit().frame(width: 28, height: 28).accessibilityHidden(
          true)
        Text(run.project.shortName + " · " + run.status).font(.caption).foregroundStyle(.secondary)
        Spacer()
        if run.active { Button("Cancel", action: cancel).font(.subheadline) }
      }
      if !run.progress.isEmpty {
        if run.active {
          Text(run.progress).foregroundStyle(.secondary)
        } else {
          DisclosureGroup("Progress") { Text(run.progress) }.font(.subheadline)
        }
      }
      if !run.result.isEmpty { Markdown(text: run.result) }
    }.textSelection(.enabled)
  }
}
