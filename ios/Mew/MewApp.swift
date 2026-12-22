import SwiftUI

extension Color {
  // The same light and dark accents as the desktop Docs palette.
  static let docsAccent = Color(
    uiColor: UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor(red: 132 / 255, green: 132 / 255, blue: 240 / 255, alpha: 1)
        : UIColor(red: 98 / 255, green: 98 / 255, blue: 220 / 255, alpha: 1)
    })
}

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
      .tint(.docsAccent)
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
  let home: Home
  @Environment(\.horizontalSizeClass) var width
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  @Environment(\.dynamicTypeSize) var size
  @State private var columns: NavigationSplitViewVisibility = .all
  @State private var menu = false
  @State private var afterMenu: (() -> Void)?
  @State private var writing = false
  @State private var sessions = false
  @State private var settings = false
  @State private var project = false
  @State private var work = false
  @State private var history = false
  @State private var failure: Run?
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
      if writing {
        HStack(spacing: 0) {
          if width == .regular {
            NavigationStack { feed }.frame(maxWidth: .infinity)
            Divider()
          }
          Writing(home: home) { writing = false }.frame(maxWidth: .infinity)
        }
        .transition(reduceMotion ? .identity : .opacity)
      } else if width == .regular {
        NavigationSplitView(columnVisibility: $columns) {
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
              .presentationBackground(Color(uiColor: .systemGroupedBackground))
          }
      }
    }
    .animation(motion, value: writing)
    .task(id: sessions) {
      while !sessions && !Task.isCancelled {
        await home.refreshSharedProject()
        try? await Task.sleep(for: .seconds(15))
      }
    }
    .fullScreenCover(isPresented: $sessions) {
      SharedSessions(home: home) { sessions = false }
    }
    .sheet(isPresented: $settings) { Settings(home: home) }
    .sheet(isPresented: $history) {
      NavigationStack {
        List(home.timeline.runs.reversed()) { run in
          NavigationLink {
            List {
              RunDetails(run: run)
              Button("Show in conversation") {
                history = false
                jump = run.id
              }
            }.navigationTitle("Run details").navigationBarTitleDisplayMode(.inline)
          } label: {
            RunSummary(run: run)
          }
        }
        .overlay {
          if home.timeline.runs.isEmpty { Text("No runs yet").foregroundStyle(.secondary) }
        }
        .navigationTitle("History").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Done") { history = false } }
      }
    }
    .sheet(item: $failure) { run in
      NavigationStack {
        List {
          RunDetails(run: run)
          if Home.validProject(run.project) && home.timeline.pending == nil {
            Section {
              let draft =
                home.timeline.project == run.project
                ? home.timeline.draft : (home.timeline.drafts?[run.project] ?? "")
              Button(draft.isEmpty ? "Use prompt as draft" : "Append to existing draft") {
                home.timeline.select(run.project)
                home.timeline.draft = draft.isEmpty ? run.prompt : draft + "\n\n" + run.prompt
                home.save()
                failure = nil
              }
            } footer: {
              Text("Review the project and prompt before starting a new cloud run.")
            }
          }
        }.navigationTitle(run.failure ?? "Run details").navigationBarTitleDisplayMode(.inline)
          .toolbar { Button("Done") { failure = nil } }
      }
    }
    .sheet(isPresented: $project) {
      NavigationStack {
        List {
          Section {
            TextField(
              "Repository URL", text: $repo,
              prompt: Text(verbatim: "https://github.com/owner/repo").foregroundStyle(
                Color.primary.opacity(0.62))
            )
            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            .accessibilityLabel("Repository URL")
            let url = repo.trimmingCharacters(in: .whitespacesAndNewlines)
            Button("Use project") { select(url) }
              .buttonStyle(ProjectActionStyle()).disabled(!Home.validProject(url))
              .listRowInsets(EdgeInsets(top: 3, leading: 16, bottom: 3, trailing: 16))
          } header: {
            Text("Public GitHub repository").foregroundStyle(Color.primary.opacity(0.72))
          }
          if !home.projects.isEmpty {
            Section {
              projectRows
            } header: {
              projectsTitle
            }
            if home.valid {
              DisclosureGroup {
                Text(verbatim: home.timeline.project).textSelection(.enabled).font(.footnote)
              } label: {
                Text("Selected project URL").foregroundStyle(Color.primary)
              }
            }
          }
        }
        .scrollContentBackground(.hidden)
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
        .navigationTitle("Choose project").navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color(uiColor: .systemGroupedBackground), for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { project = false } }
        }
      }
      .presentationDetents(
        size.isAccessibilitySize ? [.large] : [width == .regular ? .height(480) : .medium, .large]
      )
      .presentationBackground(Color(uiColor: .systemGroupedBackground))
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

  var projectsTitle: some View {
    Text("Projects").foregroundStyle(Color.primary.opacity(0.72))
  }

  var projectRows: some View {
    ForEach(home.projects, id: \.self) { item in
      Button {
        select(item)
      } label: {
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            let parts = item.shortName.split(separator: "/", maxSplits: 1)
            if parts.count == 2 {
              Text(parts[0]).font(.caption).foregroundStyle(Color.primary.opacity(0.72))
                .lineLimit(1).truncationMode(.middle)
            }
            Text(parts.last.map(String.init) ?? item.shortName)
              .lineLimit(2).truncationMode(.middle).foregroundStyle(Color.primary)
          }
          Spacer(minLength: 4)
          if item == home.timeline.project {
            Image(systemName: "checkmark").accessibilityHidden(true)
          }
        }
      }.accessibilityLabel(item.shortName)
        .accessibilityAddTraits(item == home.timeline.project ? .isSelected : [])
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
        RunSummary(run: run)
      }
    }
  }

  var sidebar: some View {
    List {
      Section {
        Group {
          Button("History", systemImage: "clock") { navigate { history = true } }
          Button("Documents", systemImage: "doc.text") { navigate { writing = true } }
          Button("Settings", systemImage: "gearshape") { navigate { settings = true } }
        }.labelStyle(AdaptiveSidebarLabelStyle(compact: size.isAccessibilitySize))
      }
      Section {
        Button("Shared sessions", systemImage: "person.2") { navigate { sessions = true } }
          .labelStyle(AdaptiveSidebarLabelStyle(compact: size.isAccessibilitySize, lines: 2))
        projectRows
        Button("Add project", systemImage: "plus") {
          navigate {
            repo = ""
            project = true
          }
        }.labelStyle(AdaptiveSidebarLabelStyle(compact: size.isAccessibilitySize))
      } header: {
        projectsTitle
      }
    }.tint(.primary)
      .navigationSplitViewColumnWidth(
        min: 230, ideal: size.isAccessibilitySize ? 318 : 270, max: 380
      )
      .navigationTitle("Mew").navigationBarTitleDisplayMode(.inline)
  }

  private var topFade: CGFloat {
    if size.isAccessibilitySize { return 28 }
    return width == .compact ? 18 : 14
  }

  var feed: some View {
    ScrollViewReader { reader in
      ScrollView {
        LazyVStack(spacing: 32 - topFade) {
          ForEach(home.timeline.runs) { run in
            Entry(
              run: run,
              review: {
                focused = false
                failure = run
              }
            ) {
              Task {
                await home.cancel(run.id)
                await home.refresh()
              }
            }
            .equatable()
            .padding(.top, topFade)  // Keep a History jump below the fade.
          }
        }.frame(maxWidth: 720).padding(.horizontal, 20).padding(.top, 10)
          .padding(.bottom)
          .frame(maxWidth: .infinity)
      }
      .overlay {
        if home.timeline.runs.isEmpty && !focused {
          VStack(spacing: 16) {
            Image("Mark").resizable().scaledToFit().frame(width: 52).accessibilityHidden(true)
            Text("What shall we work on?").font(.title2.weight(.medium))
            if !home.valid {
              Text("Choose a public GitHub project to start a cloud run.")
                .font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: 290)
            }
          }.multilineTextAlignment(.center).padding()
        }
      }
      .clipped()
      .mask {
        VStack(spacing: 0) {
          LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
            .frame(height: topFade)
          Color.black
        }
      }
      .defaultScrollAnchor(.bottom)
      .scrollDismissesKeyboard(.interactively)
      .refreshable { await home.refresh() }
      .onChange(of: jump) { _, value in
        if let value {
          // Avoid animating through a long history when selecting a distant run.
          reader.scrollTo(value, anchor: .top)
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

  var workButton: some View {
    Button {
      focused = false
      work = true
    } label: {
      HStack(spacing: 7) {
        if !size.isAccessibilitySize {
          Circle().fill(Color.docsAccent).frame(width: 7, height: 7)
        }
        Text("Active Work").fontWeight(.medium).lineLimit(2).minimumScaleFactor(0.8)
          .fixedSize(horizontal: false, vertical: true)
        Text("\(active.count)").foregroundStyle(Color.primary.opacity(0.72))
        Spacer(minLength: 0)
        Image(systemName: "chevron.up").font(.system(size: 14, weight: .medium))
      }.font(.subheadline).frame(minHeight: 44).contentShape(Rectangle())
    }.accessibilityLabel("Active Work, \(active.count)").accessibilityIdentifier("activeWork")
  }

  var workPanel: some View {
    NavigationStack {
      List { workRows }
        .scrollContentBackground(.hidden)
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
        .navigationTitle("Active Work").navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color(uiColor: .systemGroupedBackground), for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbar { Button("Done") { work = false } }
    }
    .presentationBackground(Color(uiColor: .systemGroupedBackground))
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
      // Keep the shortcut out of the way of typing, progress and recovery.
      // The Shared sessions button stays available in navigation.
      if let summary = home.sharedSummary, !focused, home.timeline.pending == nil,
        active.isEmpty, home.problem == nil
      {
        Button { sessions = true } label: {
          Label(summary, systemImage: "person.2")
            .font(.subheadline).multilineTextAlignment(.leading)
            // Match the Active Work row height at large sizes so its replacement
            // cannot cover the cancellation confirmation.
            .lineLimit(size.isAccessibilitySize ? 1 : 2).frame(minHeight: 44)
        }.accessibilityHint("Open shared project")
      }
      if !active.isEmpty {
        if width == .regular {
          workButton.popover(isPresented: $work, arrowEdge: .bottom) {
            workPanel.frame(
              width: 360,
              height: size.isAccessibilitySize ? 420 : min(420, 104 + 92 * CGFloat(active.count)))
          }
        } else {
          workButton.sheet(isPresented: $work) {
            workPanel.presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
          }
        }
      }
      if let item = home.timeline.pending {
        // Give the delivery warning and both actions priority in a short window.
        ViewThatFits(in: .vertical) {
          VStack(alignment: .leading, spacing: 0) {
            Text(item.project.shortName).font(.caption.weight(.medium)).foregroundStyle(
              Color.primary.opacity(0.72)
            )
            .lineLimit(1).truncationMode(.middle)
            Text(item.prompt).lineLimit(size.isAccessibilitySize ? 1 : 3).padding(.vertical, 5)
          }
          Text(item.prompt).font(.subheadline).lineLimit(1)
            .accessibilityLabel(item.project.shortName + ", " + item.prompt)
        }
        .padding(.top, 14)
        .layoutPriority(-1)
        if home.busy {
          ProgressView("Sending").padding(.vertical)
        } else {
          Text("Delivery unconfirmed. Retry uses the same request.").font(.footnote)
            .minimumScaleFactor(0.6)
            .foregroundStyle(Color.primary.opacity(0.72))
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 20) { retryButtons }
            VStack(alignment: .leading) { retryButtons }
          }
        }
      } else {
        MessageControls(
          home: home, focused: $focused,
          chooseProject: {
            focused = false
            repo = ""
            project = true
          }, submit: submit)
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
    .onChange(of: active.isEmpty) { _, empty in if empty { work = false } }
    .frame(maxWidth: 720).padding(.horizontal, 14).padding(.vertical, 8)
    .frame(maxWidth: .infinity).background(Color(uiColor: .systemBackground))
    .overlay(alignment: .top) {
      LinearGradient(
        colors: [.clear, Color(uiColor: .systemBackground)], startPoint: .top, endPoint: .bottom
      )
      .frame(height: 12).offset(y: -12).allowsHitTesting(false)
    }
  }

  @ViewBuilder var retryButtons: some View {
    Button(action: submit) {
      Text("Retry submission").lineLimit(2).fixedSize(horizontal: false, vertical: true)
        .foregroundStyle(scheme == .dark ? Color.black : Color.white)
    }
    .buttonStyle(.borderedProminent).tint(.docsAccent)
    .buttonBorderShape(size.isAccessibilitySize ? .roundedRectangle(radius: 18) : .capsule)
    .controlSize(.large)
    Button {
      dismissPending = true
    } label: {
      Text("Dismiss").foregroundStyle(Color.primary.opacity(0.72))
        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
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

private struct MessageControls: View {
  let home: Home
  @FocusState.Binding var focused: Bool
  let chooseProject: () -> Void
  let submit: () -> Void
  @Environment(\.dynamicTypeSize) var size

  var body: some View {
    VStack(spacing: 0) {
      TextField(
        size.isAccessibilitySize ? "Message" : "Message Home",
        text: Binding(
          get: { home.message },
          set: { home.edit(.message, text: $0) }
        ), axis: .vertical
      )
      .lineLimit(1...(size.isAccessibilitySize ? 2 : 5)).focused($focused)
      .frame(minHeight: 44).padding(.top, 5).accessibilityLabel("Message Home")
      .accessibilityIdentifier("composer").accessibilityHint(
        home.valid
          ? "Cloud run in " + home.timeline.project.shortName
          : "Choose a project before sending"
      )
      HStack(spacing: 8) {
        Button {
          chooseProject()
        } label: {
          HStack(spacing: 5) {
            if home.valid {
              ViewThatFits(in: .horizontal) {
                Text(home.timeline.project.shortName).lineLimit(1).fixedSize()
                Text(
                  home.timeline.project.split(separator: "/").last.map(String.init)
                    ?? home.timeline.project
                )
                .lineLimit(1).truncationMode(.middle)
              }
            } else {
              Text("Choose project").lineLimit(2)
            }
            Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
          }.font(.subheadline).foregroundStyle(.primary.opacity(0.7)).frame(minHeight: 44)
        }.accessibilityLabel(home.valid ? home.timeline.project.shortName : "Choose project")
          .accessibilityHint("Choose a public GitHub repository").accessibilityIdentifier(
            "projectPicker")
        Spacer(minLength: 0)
        Button(
          home.valid ? "Send cloud run" : "Choose project before sending",
          systemImage: home.valid ? "arrow.up.circle.fill" : "plus.circle.fill"
        ) {
          if home.valid {
            submit()
          } else {
            chooseProject()
          }
        }
        .labelStyle(.iconOnly).font(.system(size: 34)).frame(width: 44, height: 44).tint(
          .docsAccent
        )
        .disabled(home.message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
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

private struct ProjectActionStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(enabled ? Color.docsAccent : Color.primary.opacity(0.65))
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.6 : 1)
  }
}

private struct AdaptiveSidebarLabelStyle: LabelStyle {
  let compact: Bool
  var lines = 1
  func makeBody(configuration: Configuration) -> some View {
    if compact {
      configuration.title.lineLimit(lines).minimumScaleFactor(0.8)
    } else {
      Label(configuration)
    }
  }
}

struct RunSummary: View {
  let run: Run
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(run.prompt).lineLimit(2)
      Group {
        if size.isAccessibilitySize {
          Text(run.project.shortName).lineLimit(1).truncationMode(.middle)
          Text(run.status.capitalized)
        } else {
          Text(run.project.shortName + " · " + run.status.capitalized)
            .lineLimit(2).truncationMode(.middle)
        }
      }.font(.footnote).foregroundStyle(.primary.opacity(0.7))
    }
  }
}

struct RunDetails: View {
  let run: Run
  var body: some View {
    Section("Prompt") { Text(run.prompt).textSelection(.enabled) }
    Section {
      LabeledContent("Project", value: run.project.shortName)
      LabeledContent(
        "Status", value: run.status.replacingOccurrences(of: "_", with: " ").capitalized)
      LabeledContent("Run ID", value: run.id)
    }.textSelection(.enabled)
    if !run.progress.isEmpty {
      Section("Progress") { Text(run.progress).textSelection(.enabled) }
    }
  }
}

private struct Entry: View, Equatable {
  let run: Run
  let review: () -> Void
  let cancel: () -> Void

  // The actions always target this run in the owning workspace. Rebuilding
  // the tray or updating a different run leaves this reply unchanged.
  static func == (lhs: Self, rhs: Self) -> Bool { lhs.run == rhs.run }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(run.prompt).padding(12).background(
        Color.docsAccent.opacity(0.12), in: .rect(cornerRadius: 16)
      )
      .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 28)
      .textSelection(.enabled)

      if run.active {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 12) { liveStatus }
          VStack(alignment: .leading, spacing: 4) { liveStatus }
        }
      } else if let reason = run.failure {
        Button(action: review) {
          Label(reason + " · Review request", systemImage: "exclamationmark.circle")
            .frame(minHeight: 44)
        }.accessibilityHint("Check project and progress, or prepare a new draft")
      } else if run.cancelled {
        Text("Cancelled").font(.subheadline).foregroundStyle(Color.primary.opacity(0.72))
      } else if run.result.isEmpty {
        Text("No output returned.").foregroundStyle(.secondary)
      }

      if !run.result.isEmpty { Markdown(text: run.result) }
    }
  }

  @ViewBuilder private var liveStatus: some View {
    let message = run.progress.isEmpty ? run.status.capitalized : run.progress
    Text(message).foregroundStyle(.primary.opacity(0.7)).frame(
      maxWidth: .infinity, alignment: .leading
    )
    .accessibilityLabel("Cloud progress for " + run.project.shortName + ", " + message)
    .accessibilityAddTraits(.updatesFrequently)
    Button(action: cancel) {
      Text("Cancel").font(.subheadline)
        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
    .accessibilityHint(run.prompt).fixedSize(horizontal: true, vertical: false)
  }
}
