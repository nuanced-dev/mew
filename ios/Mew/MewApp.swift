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
      #if DEBUG
        .preferredColorScheme(
          home.cloud.fixture && CommandLine.arguments.contains("-largeDark") ? .dark : nil
        )
        .transformEnvironment(\.dynamicTypeSize) { size in
          if home.cloud.fixture && CommandLine.arguments.contains("-largeDark") {
            size = .accessibility1
          }
        }
      #endif
      .tint(.indigo)
      .onChange(of: phase) { _, value in
        if value != .active && home.loaded && home.session != nil { home.save() }
      }
      .task {
        home.restore()
        #if DEBUG
          if home.cloud.fixture && CommandLine.arguments.contains("-firstUse") { home.logout() }
          if home.cloud.fixture { home.cloud.mock.requestID = home.timeline.pending?.requestId }
          if CommandLine.arguments.contains("-exercise") { await home.exercise() }
        #endif
      }
      .task(id: phase == .active ? home.session?.file : nil) {
        while phase == .active && home.session != nil && !Task.isCancelled {
          await home.refresh()
          try? await Task.sleep(
            for: .seconds(
              home.problem != nil || home.timeline.runs.contains(where: \.active) ? 2 : 12))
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
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  @Environment(\.dynamicTypeSize) var size
  @State private var menu = false
  @State private var afterMenu: (() -> Void)?
  @State private var writing = false
  @State private var settings = false
  @State private var project = false
  @State private var work = false
  @State private var repo = ""
  @State private var jump: String?
  @State private var sent = false
  @State private var dismissPending = false
  @FocusState private var focused: Bool

  var active: [Run] { home.timeline.runs.filter(\.active) }
  var motion: Animation? {
    #if DEBUG
      if home.cloud.fixture && CommandLine.arguments.contains("-reduceMotion") { return nil }
    #endif
    return reduceMotion ? nil : .snappy(duration: 0.22, extraBounce: 0)
  }

  func navigate(_ action: @escaping () -> Void) {
    focused = false
    if menu {
      afterMenu = action
      menu = false
    } else {
      action()
    }
  }

  var body: some View {
    Group {
      if width == .regular {
        NavigationSplitView {
          sidebar
        } detail: {
          feed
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
          ) {
            NavigationStack { sidebar }
              .presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
              .presentationDragIndicator(.visible)
          }
      }
    }
    .sheet(isPresented: $writing) { Writing(home: home) }
    .sheet(isPresented: $settings) { Settings(home: home) }
    .sheet(isPresented: $work) {
      NavigationStack {
        List { workRows }.navigationTitle("Active Work").navigationBarTitleDisplayMode(.inline)
          .toolbar { Button("Done") { work = false } }
      }.presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
    }
    .sheet(isPresented: $project) {
      NavigationStack {
        List {
          Section("Public GitHub repository") {
            TextField(
              "Repository URL", text: $repo, prompt: Text(verbatim: "https://github.com/owner/repo")
            )
            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            .accessibilityLabel("Repository URL")
            let url = repo.trimmingCharacters(in: .whitespacesAndNewlines)
            Button("Use project") { select(url) }.disabled(!Home.validProject(url))
          }
          if !home.projects.isEmpty { Section("Projects") { projectRows } }
        }.navigationTitle("Choose project").navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { project = false } }
          }
      }.presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
    }
    .sensoryFeedback(.selection, trigger: home.timeline.project)
    .sensoryFeedback(.impact(weight: .light), trigger: sent)
  }

  func select(_ url: String) {
    home.timeline.select(url)
    home.save()
    project = false
    menu = false
  }

  var projectRows: some View {
    ForEach(home.projects, id: \.self) { item in
      Button {
        select(item)
      } label: {
        HStack {
          Text(item.shortName).foregroundStyle(.primary)
          Spacer()
          if item == home.timeline.project {
            Image(systemName: "checkmark").accessibilityHidden(true)
          }
        }
      }.accessibilityAddTraits(item == home.timeline.project ? .isSelected : [])
    }
  }

  @ViewBuilder var workRows: some View {
    if active.isEmpty { Text("No active runs").foregroundStyle(.secondary) }
    ForEach(active) { run in
      Button {
        work = false
        menu = false
        jump = run.id
      } label: {
        VStack(alignment: .leading, spacing: 4) {
          Text(run.prompt).lineLimit(2)
          Text(run.project.shortName + " · " + run.status.capitalized)
            .font(.footnote).foregroundStyle(.primary.opacity(0.7))
        }
      }
    }
  }

  var sidebar: some View {
    List {
      Section {
        Button("Documents", systemImage: "doc.text") { navigate { writing = true } }
        Button("Settings", systemImage: "gearshape") { navigate { settings = true } }
      }
      if !active.isEmpty { Section("Active Work") { workRows } }
      Section("Projects") {
        projectRows
        Button("Add project", systemImage: "plus") {
          navigate {
            repo = ""
            project = true
          }
        }
      }
    }.tint(.primary).navigationTitle("Mew").navigationBarTitleDisplayMode(.inline)
  }

  var feed: some View {
    ScrollViewReader { reader in
      ScrollView {
        LazyVStack(spacing: 32) {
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
        if home.timeline.runs.isEmpty && !focused {
          VStack(spacing: 16) {
            Image("Mark").resizable().scaledToFit().frame(width: 52).accessibilityHidden(true)
            Text("What shall we work on?").font(.title2.weight(.medium))
            if !home.valid {
              Text("Choose a public GitHub project to run your first message in the cloud.")
                .font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: 290)
            }
          }.multilineTextAlignment(.center).padding()
        }
      }
      .clipped()
      .defaultScrollAnchor(.bottom)
      .scrollDismissesKeyboard(.interactively)
      .refreshable { await home.refresh() }
      .onChange(of: jump) { _, value in
        if let value {
          withAnimation(motion) { reader.scrollTo(value, anchor: .top) }
          jump = nil
        }
      }
      .onChange(of: home.timeline.runs.last?.id) { _, id in
        if let id { reader.scrollTo(id, anchor: .bottom) }
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) { composer }
    .navigationBarTitleDisplayMode(.inline)
    .toolbarBackground(.hidden, for: .navigationBar)
    .toolbar {
      if width != .regular {
        ToolbarItem(placement: .topBarLeading) {
          Button("Navigation", systemImage: "line.3.horizontal") {
            focused = false
            menu = true
          }
        }
      }
      if focused {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Dismiss keyboard", systemImage: "keyboard.chevron.compact.down") {
            focused = false
          }
        }
      }
    }
    .tint(.primary)
    .onAppear {
      #if DEBUG
        if home.cloud.fixture && CommandLine.arguments.contains("-keyboard") { focused = true }
      #endif
    }
  }

  var composer: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let problem = home.problem {
        Button {
          Task { await home.refresh() }
        } label: {
          Label(problem, systemImage: "arrow.clockwise").font(.footnote).frame(minHeight: 44)
        }.accessibilityHint("Refresh cloud runs")
      }
      if !active.isEmpty {
        Button {
          focused = false
          work = true
        } label: {
          HStack(spacing: 7) {
            Circle().fill(.indigo).frame(width: 7, height: 7)
            Text("Active Work").fontWeight(.medium)
            Text("\(active.count)").foregroundStyle(.secondary)
            Spacer()
            Image(systemName: "chevron.up").font(.caption)
          }.font(.subheadline).frame(minHeight: 44).contentShape(Rectangle())
        }.accessibilityLabel("Active Work, \(active.count)").accessibilityIdentifier("activeWork")
      }
      if let item = home.timeline.pending {
        Text(item.project.shortName).font(.caption.weight(.medium)).foregroundStyle(.secondary)
          .padding(.top, 14)
        Text(item.prompt).lineLimit(size.isAccessibilitySize ? 1 : 3).padding(.vertical, 5)
        if home.busy {
          ProgressView("Sending").padding(.vertical)
        } else {
          Text("Delivery unconfirmed. Retry uses the same request.").font(.footnote)
            .foregroundStyle(.secondary)
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 20) { retryButtons }
            VStack(alignment: .leading) { retryButtons }
          }
        }
      } else {
        TextField("Message Home", text: $home.timeline.draft, axis: .vertical)
          .lineLimit(1...(size.isAccessibilitySize ? 2 : 5)).focused($focused)
          .frame(minHeight: 44).padding(.top, 5).accessibilityLabel("Message Home")
          .accessibilityIdentifier("composer").accessibilityHint(
            home.valid
              ? "Cloud run in " + home.timeline.project.shortName
              : "Choose a project before sending"
          )
          .task(id: home.timeline.draft) {
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            if home.session != nil { home.save() }
          }
        HStack(spacing: 8) {
          Button {
            focused = false
            repo = ""
            project = true
          } label: {
            HStack(spacing: 5) {
              Text(home.valid ? home.timeline.project.shortName : "Choose project")
                .lineLimit(1).truncationMode(.middle)
              Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
            }.font(.subheadline).foregroundStyle(.primary.opacity(0.7)).frame(minHeight: 44)
          }.accessibilityHint("Choose a public GitHub repository").accessibilityIdentifier(
            "projectPicker")
          Spacer(minLength: 0)
          Button(
            home.valid ? "Send cloud run" : "Choose project before sending",
            systemImage: home.valid ? "arrow.up.circle.fill" : "plus.circle.fill"
          ) {
            if home.valid {
              submit()
            } else {
              focused = false
              repo = ""
              project = true
            }
          }
          .labelStyle(.iconOnly).font(.system(size: 34)).frame(width: 44, height: 44)
          .disabled(home.timeline.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.leading, 17).padding(.trailing, 12).padding(.bottom, 6)
    .background(Color(uiColor: .systemBackground), in: .rect(cornerRadius: 24))
    .overlay {
      RoundedRectangle(cornerRadius: 24).stroke(
        .primary.opacity(focused ? 0.28 : 0.14), lineWidth: 1)
    }
    .shadow(color: .black.opacity(0.05), radius: 9, y: 3)
    .animation(motion, value: focused)
    .animation(motion, value: active.count)
    .frame(maxWidth: 720).padding(.horizontal, 14).padding(.vertical, 8)
    .frame(maxWidth: .infinity).background(Color(uiColor: .systemBackground))
  }

  @ViewBuilder var retryButtons: some View {
    Button("Retry submission") { submit() }.frame(minHeight: 44)
    Button("Dismiss") { dismissPending = true }.frame(minHeight: 44)
      .confirmationDialog(
        "Stop retrying this request?", isPresented: $dismissPending, titleVisibility: .visible
      ) {
        Button("Return to draft") {
          guard let item = home.timeline.pending, !home.busy else { return }
          home.timeline.select(item.project)
          home.timeline.draft = item.prompt
          home.timeline.pending = nil
          home.problem = nil
          home.save()
        }
      } message: {
        Text(
          "The run may already exist. Check your conversation before sending again. Sending a draft creates a new request."
        )
      }
  }

  func submit() {
    focused = false
    sent.toggle()
    Task {
      await home.send()
      await home.refresh()
    }
  }
}

struct Settings: View {
  let home: Home
  @Environment(\.dismiss) var dismiss
  @State private var signingOut = false
  var body: some View {
    NavigationStack {
      Form {
        Section {
          LabeledContent("Service", value: "app.nuanced.dev")
          Button("Refresh runs") { Task { await home.refresh() } }.disabled(home.refreshing)
          if let problem = home.problem { Text(problem).foregroundStyle(.secondary) }

        } header: {
          Text("Cloud")
        } footer: {
          Text(
            "Each message starts a separate cloud run. Mew saves your conversation and project drafts on this device."
          )
        }
        Section {
          Button("Sign out", role: .destructive) { signingOut = true }.disabled(home.busy)
        }
      }.navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Done") { dismiss() } }
        .confirmationDialog(
          "Clear this device’s session, drafts and pending request?", isPresented: $signingOut,
          titleVisibility: .visible
        ) {
          Button("Sign out", role: .destructive) { home.logout() }
        }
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
      Text(run.prompt).padding(12).background(.primary.opacity(0.06), in: .rect(cornerRadius: 16))
        .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 28)
      HStack {
        Image("Mark").resizable().scaledToFit().frame(width: 21, height: 21).accessibilityHidden(
          true)
        Text(run.project.shortName + " · " + run.status.capitalized)
          .font(.footnote).foregroundStyle(.primary.opacity(0.7))
        Spacer()
        if run.active {
          Button("Cancel", action: cancel).font(.subheadline).frame(minHeight: 44)
            .accessibilityHint(run.prompt).fixedSize(horizontal: true, vertical: false)
        }
      }
      if !run.progress.isEmpty {
        if run.active {
          Text(run.progress).foregroundStyle(.primary.opacity(0.7))
        } else {
          DisclosureGroup("Progress") { Text(run.progress) }.font(.subheadline)
        }
      }
      if !run.result.isEmpty { Markdown(text: run.result) }
    }.textSelection(.enabled)
  }
}
