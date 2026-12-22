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
            size =
              CommandLine.arguments.contains("-maximumType") ? .accessibility5 : .accessibility1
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
          if home.cloud.fixture {
            if CommandLine.arguments.contains("-firstUse") { home.logout() }
            if CommandLine.arguments.contains("-exercise") {
              // Start an independent fixture even after an interrupted send.
              await home.exercise()
            } else {
              home.cloud.mock.requestID = home.timeline.pending?.requestId
            }
          }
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

extension DynamicTypeSize {
  // At the two largest sizes, reserve the full width for reading and
  // writing. Keep the controls and prompts in scalable, secondary styles.
  fileprivate var needsCompactControls: Bool { self >= .accessibility4 }
  fileprivate var controlFont: Font { needsCompactControls ? .caption : .subheadline }
  fileprivate var requestFont: Font { needsCompactControls ? .subheadline : .body }
  fileprivate var editorSpacing: CGFloat { self >= .xxxLarge && !needsCompactControls ? 10 : 0 }
}

// On iPad, starting the scroll and closing the popover can cause two expensive
// layouts in one frame. Start the scroll immediately and close on the next refresh.
@MainActor
private final class WorkDismissal: NSObject {
  private let presented: Binding<Bool>

  init(_ presented: Binding<Bool>) {
    self.presented = presented
  }

  func schedule() -> CADisplayLink {
    let link = CADisplayLink(target: self, selector: #selector(dismiss(_:)))
    link.add(to: .main, forMode: .common)
    return link
  }

  @objc private func dismiss(_ link: CADisplayLink) {
    link.invalidate()
    presented.wrappedValue = false
  }
}

struct Workspace: View {
  private enum Transcript { case end }
  private struct ReadingPosition: Equatable {
    let size: CGSize
    let contentHeight: CGFloat
    let nearEnd: Bool
    let pastEnd: Bool
    let aligned: Bool
  }

  let home: Home
  @Environment(\.horizontalSizeClass) var width
  @Environment(\.verticalSizeClass) private var height
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  @Environment(\.dynamicTypeSize) var size
  @ScaledMetric(relativeTo: .body) private var turnSpacing: CGFloat = 16
  @State private var columns: NavigationSplitViewVisibility = .all
  @State private var menu = false
  @State private var afterMenu: (() -> Void)?
  @State private var writing = false
  @State private var sessions = false
  @State private var settings = false
  @State private var project = false
  @State private var work = false
  @State private var workDismissal: CADisplayLink?
  @State private var history = false
  @State private var failure: Run?
  @State private var repo = ""
  @State private var editingRepository = false
  @State private var jump: String?
  @State private var readingPosition: ReadingPosition?
  @State private var sent = false
  @State private var dismissPending = false
  @State private var shortWindow = false
  @FocusState private var focused: Bool

  var active: [Run] { home.timeline.runs.filter(\.active) }
  // A wide phone can become regular-width in landscape. Keep its navigation
  // stack and first responder intact when the available height is compact.
  private var twoColumns: Bool { width == .regular && height != .compact }
  private var inlineComposer: Bool { height == .compact && focused }
  private var compactWork: Bool {
    !twoColumns && size.isAccessibilitySize && (focused || height == .compact)
  }
  private var largeText: Bool { size >= .xxxLarge }
  private var expandProjects: Bool {
    largeText || home.projects.contains(where: { $0.shortName.count > 40 })
  }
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
          if twoColumns {
            NavigationStack { feed }.frame(maxWidth: .infinity)
            Divider()
          }
          Writing(home: home) { writing = false }.frame(maxWidth: .infinity)
        }
        .transition(reduceMotion ? .identity : .opacity)
      } else if twoColumns {
        NavigationSplitView(columnVisibility: $columns) {
          sidebar
        } detail: {
          feed
        }
        .navigationSplitViewStyle(.balanced)
      } else {
        NavigationStack { feed }
          .sheet(isPresented: $work) {
            workPanel.presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
          }
          .sheet(
            isPresented: $menu,
            onDismiss: {
              afterMenu?()
              afterMenu = nil
            }
          ) {
            NavigationStack { sidebar }
              .presentationDetents(expandProjects ? [.large] : [.medium, .large])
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
        .toolbar { Button("Done") { history = false }.tint(.primary) }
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
          .toolbar { Button("Done") { failure = nil }.tint(.primary) }
      }
    }
    .sheet(isPresented: $project, onDismiss: { editingRepository = false }) {
      if #available(iOS 18, *), twoColumns, largeText {
        projectPicker.presentationSizing(.page)
      } else {
        projectPicker.presentationDetents(
          twoColumns && !expandProjects ? [.height(480), .large] : [.large])
      }
    }
    .sensoryFeedback(.selection, trigger: home.timeline.project)
    .sensoryFeedback(.impact(weight: .light), trigger: sent)
  }

  private var projectPicker: some View {
    let url = repo.trimmingCharacters(in: .whitespacesAndNewlines)
    let valid = Home.validProject(url)
    let adding = editingRepository || !repo.isEmpty
    let compact = height == .compact
    let useProject = Button("Use project") { select(url) }
    return NavigationStack {
      List {
        Section {
          RepositoryField(repo: $repo, editing: $editingRepository, compact: compact) {
            if valid { select(url) }
          }
          if !compact {
            useProject.buttonStyle(ProjectActionStyle()).disabled(!valid)
              .listRowInsets(EdgeInsets(top: 3, leading: 16, bottom: 3, trailing: 16))
          }
        } header: {
          if !compact {
            Text("Public GitHub repository").foregroundStyle(Color.primary.opacity(0.72))
          }
        } footer: {
          if !editingRepository && !repo.isEmpty && !valid {
            Text(verbatim: "Use a URL like https://github.com/owner/repo")
              .foregroundStyle(Color.primary.opacity(0.78))
              .fixedSize(horizontal: false, vertical: true)
          }
        }
        // Keep a new address separate until the user confirms or clears it.
        // A tap in the saved list would otherwise abandon the address.
        if !adding && !home.projects.isEmpty {
          Section {
            projectRows(expanded: true)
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
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle(adding ? "Add project" : "Choose project")
      .navigationBarTitleDisplayMode(.inline)
      .toolbarBackground(Color(uiColor: .systemGroupedBackground), for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { project = false } }
        if compact && valid {
          ToolbarItem(placement: .primaryAction) { useProject }
        }
      }
    }
    .tint(.primary)
    .interactiveDismissDisabled(!repo.isEmpty)
    .presentationBackground(Color(uiColor: .systemGroupedBackground))
  }

  func select(_ url: String) {
    home.timeline.select(url)
    home.save()
    project = false
    menu = false
  }

  var projectsTitle: some View {
    Text("Projects").foregroundStyle(Color.primary.opacity(0.84))
  }

  func projectRows(expanded: Bool) -> some View {
    let projects = home.projects
    let names = projects.map(ProjectName.init)
    return ForEach(projects, id: \.self) { item in
      Button {
        select(item)
      } label: {
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            let name = ProjectName(item)
            let compact = name.compact(among: names)
            if !name.owner.isEmpty {
              Text(verbatim: expanded ? name.owner : compact.owner)
                .font(.caption).foregroundStyle(Color.primary.opacity(0.72))
                .lineLimit(expanded ? nil : 1)
                .truncationMode(compact.owner.hasPrefix("…") ? .tail : .middle)
            }
            let shortened = compact.repository.hasPrefix("…")
            Text(verbatim: expanded ? name.repository : compact.repository)
              .foregroundStyle(Color.primary)
              .lineLimit(expanded ? nil : shortened && size.isAccessibilitySize ? 1 : 2)
              .truncationMode(shortened ? .tail : .middle)
          }
          .multilineTextAlignment(.leading)
          .fixedSize(horizontal: false, vertical: true)
          Spacer(minLength: 4)
          if item == home.timeline.project {
            Image(systemName: "checkmark").font(.system(size: 18, weight: .semibold))
              .accessibilityHidden(true)
          }
        }
      }.accessibilityLabel(item.shortName)
        .accessibilityAddTraits(item == home.timeline.project ? .isSelected : [])
    }
  }

  @ViewBuilder var workRows: some View {
    let runs = active
    if runs.isEmpty { Text("No active runs").foregroundStyle(.secondary) }
    ForEach(runs) { run in
      Button {
        jump = run.id
        if !twoColumns { work = false }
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
        projectRows(expanded: false)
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
      .scrollContentBackground(.hidden)
      .background(Color(uiColor: .systemBackground).ignoresSafeArea())
      .navigationSplitViewColumnWidth(
        min: 230, ideal: size.isAccessibilitySize ? 318 : 270, max: 380
      )
      .navigationTitle("Mew").navigationBarTitleDisplayMode(.inline)
  }

  private var topFade: CGFloat {
    if inlineComposer || shortRecovery || size.needsCompactControls { return 12 }
    if size.isAccessibilitySize { return 28 }
    return twoColumns ? 14 : 18
  }

  private var transcript: some View {
    ScrollViewReader { reader in
      ScrollView {
        let spacing = shortRecovery && !size.needsCompactControls ? 16 : max(32, turnSpacing)
        LazyVStack(spacing: spacing - topFade) {
          ForEach(home.timeline.runs) { run in
            Entry(
              run: run,
              compactProgress: compactWork && run.active,
              compactPrompt: run.active && narrowRecovery && shortWindow && !shortRecovery,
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
        }
        .frame(maxWidth: 720).padding(.horizontal, size.needsCompactControls ? 14 : 20).padding(
          .top, 10
        )
        .padding(.bottom, compactWork || shortRecovery || narrowRecovery ? 4 : 14)
        .frame(maxWidth: .infinity)
        .id(Transcript.end)
        .onGeometryChange(for: ReadingPosition.self) { content in
          let viewport = content.bounds(of: .scrollView) ?? .zero
          let lastOffset = max(0, content.size.height - viewport.height)
          return ReadingPosition(
            size: viewport.size, contentHeight: content.size.height,
            nearEnd: viewport.minY >= lastOffset - 24, pastEnd: viewport.minY > lastOffset + 1,
            aligned: abs(viewport.minY - lastOffset) <= 1)
        } action: { next in
          // Rotation can briefly report a zero-height viewport. Its offset
          // doesn't describe where the reader was before the keyboard moved.
          guard next.size.height > 0, next.size.width > 0 else { return }
          let previous = readingPosition
          readingPosition = next
          // A keyboard or toolbar transition can leave a stale offset past
          // the last row. Correct it, or recover a lost bottom anchor after
          // reflow. Leave ordinary scrolling and an aligned bottom alone.
          guard let previous,
            previous.size != next.size || previous.contentHeight != next.contentHeight,
            next.pastEnd || (previous.nearEnd && !next.aligned)
          else { return }
          reader.scrollTo(Transcript.end, anchor: .bottom)
        }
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
          if twoColumns && work {
            workDismissal?.invalidate()
            workDismissal = WorkDismissal($work).schedule()
          }
        }
      }
      .onChange(of: home.timeline.runs.last?.id) { _, id in
        // Align the full transcript so the last row keeps its bottom padding.
        if id != nil { reader.scrollTo(Transcript.end, anchor: .bottom) }
      }
    }
  }

  // A landscape recovery card leaves too little height for both the
  // navigation bar and live progress. Keep the menu beside the transcript.
  private var shortRecovery: Bool {
    height == .compact && home.timeline.pending != nil
  }

  private var narrowRecovery: Bool {
    !twoColumns && size.isAccessibilitySize && home.timeline.pending != nil
      && home.timeline.runs.contains(where: \.active)
  }

  private var inlineRecovery: Bool {
    shortRecovery || (narrowRecovery && shortWindow)
  }

  private func showMenu() {
    focused = false
    menu = true
  }

  var feed: some View {
    VStack(spacing: 0) {
      transcript
        // Leave room for the active request and its progress above the retry card.
        .frame(minHeight: narrowRecovery && !shortRecovery ? 184 : nil)
        .padding(.leading, shortRecovery ? 48 : 0)
        .overlay(alignment: .topLeading) {
          if shortRecovery {
            Button(action: showMenu) {
              Label("Navigation", systemImage: "line.3.horizontal")
                .labelStyle(.iconOnly).font(.system(size: 18, weight: .medium))
                .frame(width: 44, height: 44).contentShape(Rectangle())
                .background(.thinMaterial, in: .circle)
            }.padding(.leading, 8).padding(.top, 4)
          }
        }
      composer.layoutPriority(1)
    }
    .navigationBarTitleDisplayMode(.inline)
    .onGeometryChange(for: Bool.self) { window in
      // At maximum type, a separate work row leaves too little room for both
      // requests in an SE-sized or floating window.
      window.size.height < 620
    } action: {
      shortWindow = $0
    }
    .toolbar(inlineComposer || shortRecovery ? .hidden : .automatic, for: .navigationBar)
    .toolbarBackground(.hidden, for: .navigationBar)
    .toolbar {
      if !twoColumns {
        ToolbarItem(placement: .topBarLeading) {
          Button("Navigation", systemImage: "line.3.horizontal", action: showMenu)
        }
      }
      if focused && !inlineComposer {
        if compactWork, let problem = home.problem {
          ToolbarItem(placement: .topBarTrailing) { problemButton(problem, compact: true) }
        }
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

  func workButton(count: Int, compact: Bool = false) -> some View {
    Button {
      focused = false
      work = true
    } label: {
      HStack(spacing: compact ? 5 : largeText ? 12 : 7) {
        if !size.isAccessibilitySize && !compact {
          Circle().fill(Color.docsAccent).frame(width: 7, height: 7)
        }
        if !compact {
          Text("Active Work").fontWeight(.medium).lineLimit(1).minimumScaleFactor(0.8)
            .fixedSize(horizontal: false, vertical: true)
        }
        Text("\(count)").font(compact || size.needsCompactControls ? .caption2 : .footnote)
          .monospacedDigit().fixedSize()
          .foregroundStyle(Color.primary.opacity(0.72))
        if !compact { Spacer(minLength: 0) }
        Image(systemName: "chevron.up").font(.system(size: 14, weight: .medium))
      }.font(size.controlFont)
        .padding(.horizontal, compact ? 7 : 0)
        .frame(minWidth: 44, minHeight: 44)
        .background {
          if compact { Capsule().fill(Color.docsAccent.opacity(0.12)) }
        }
        .contentShape(Rectangle())
    }.accessibilityLabel("Active Work, \(count)").accessibilityIdentifier("activeWork")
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
    .tint(.primary)
    .onDisappear {
      workDismissal?.invalidate()
      workDismissal = nil
    }
    .presentationBackground(Color(uiColor: .systemGroupedBackground))
  }

  private func problemButton(_ message: String, compact: Bool) -> some View {
    Button {
      if compact { focused = false }
      Task { await home.refresh() }
    } label: {
      if compact {
        Label(message, systemImage: "exclamationmark.icloud")
          .labelStyle(.iconOnly).font(.system(size: 22))
          .frame(width: 44, height: 44).contentShape(Rectangle())
      } else {
        Label(message, systemImage: "arrow.clockwise")
          .font(.footnote).minimumScaleFactor(0.85).frame(minHeight: 44)
      }
    }
    .accessibilityHint("Refresh cloud runs")
  }

  var composer: some View {
    let activeCount = active.count
    // A pending request replaces the editor. On short screens and at the largest
    // text sizes, put Active Work beside Retry to leave room for Cancel.
    let compactFooter =
      home.timeline.pending != nil
      ? inlineRecovery && !home.busy
      : compactWork || (!twoColumns && size.needsCompactControls)
    let workInFooter = activeCount > 0 && compactFooter && !inlineComposer
    let layout =
      inlineComposer
      ? AnyLayout(HStackLayout(spacing: 14))
      : AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
    return layout {
      if let problem = home.problem, inlineComposer || !focused || !compactWork {
        problemButton(problem, compact: inlineComposer)
      }
      // Keep the shortcut out of the way of typing, progress and recovery.
      // The Shared sessions button stays available in navigation.
      if let summary = home.sharedSummary, !focused, home.timeline.pending == nil,
        activeCount == 0, home.problem == nil
      {
        Button {
          sessions = true
        } label: {
          Label(summary, systemImage: "person.2")
            .font(size.controlFont).multilineTextAlignment(.leading)
            // Match the Active Work row height at large sizes so its replacement
            // cannot cover the cancellation confirmation.
            .lineLimit(size.isAccessibilitySize ? 1 : 2).frame(minHeight: 44)
        }.accessibilityHint("Open shared project")
      }
      if activeCount > 0 && !workInFooter {
        if twoColumns {
          workButton(count: activeCount).popover(isPresented: $work, arrowEdge: .bottom) {
            workPanel.frame(
              width: 360,
              height: size.isAccessibilitySize ? 420 : min(420, 104 + 92 * CGFloat(activeCount)))
          }
        } else {
          workButton(count: activeCount, compact: inlineComposer)
        }
      }
      if let item = home.timeline.pending {
        // Give the delivery warning and both actions priority in a short window.
        let destination = ProjectName(item.project)
          .compact(among: home.projects.map(ProjectName.init)).destination
        let projectName = ProjectTitle(project: item.project, compact: destination)
          .font(.caption.weight(.medium)).foregroundStyle(Color.primary.opacity(0.72))
          .accessibilityLabel(item.project.shortName)
        if shortRecovery {
          HStack(alignment: .firstTextBaseline, spacing: 16) {
            projectName
            Text(item.prompt).font(size.needsCompactControls ? .caption : size.requestFont)
          }
          .lineLimit(1).padding(.top, 8)
        } else {
          ViewThatFits(in: .vertical) {
            VStack(alignment: .leading, spacing: 0) {
              projectName
              Text(item.prompt).font(size.requestFont)
                .lineLimit(size.isAccessibilitySize ? 1 : 3)
                .padding(.vertical, size.needsCompactControls ? 2 : 5)
            }
            Text(item.prompt).font(.subheadline).lineLimit(1)
              .accessibilityLabel(item.project.shortName + ", " + item.prompt)
          }
          .padding(.top, size.needsCompactControls ? 10 : 14)
          .layoutPriority(-1)
        }
        if home.busy {
          ProgressView("Sending").padding(.vertical)
        } else {
          Text("Delivery unconfirmed. Retry uses the same request.").font(
            size.needsCompactControls ? .caption2 : .footnote
          )
          .lineLimit(shortRecovery ? 1 : nil)
          .minimumScaleFactor(0.6)
          .layoutPriority(workInFooter ? 1 : 0)
          .foregroundStyle(Color.primary.opacity(0.72))
          .padding(.vertical, 5)
          HStack(spacing: 8) {
            if narrowRecovery && !shortRecovery {
              retryButtons(compact: true)
            } else {
              ViewThatFits(in: .horizontal) {
                HStack(spacing: size.needsCompactControls ? 10 : 20) { retryButtons() }
                if size.isAccessibilitySize {
                  HStack(spacing: 16) { retryButtons(compact: true) }
                    .padding(.vertical, 8)
                }
                VStack(alignment: .leading) { retryButtons() }
              }
            }
            if workInFooter {
              Spacer(minLength: 0)
              workButton(count: activeCount, compact: true)
            }
          }
        }
      } else {
        MessageControls(
          home: home, focused: $focused, inline: inlineComposer,
          destination: ProjectName(home.timeline.project)
            .compact(among: home.projects.map(ProjectName.init)).destination,
          chooseProject: {
            focused = false
            repo = ""
            project = true
          }, submit: submit
        ) {
          if workInFooter { workButton(count: activeCount, compact: true) }
        }
        .padding(.top, activeCount > 0 && !inlineComposer && !workInFooter ? size.editorSpacing : 0)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.leading, 17).padding(.trailing, 12)
    .padding(.top, largeText && activeCount > 0 && !inlineComposer && !inlineRecovery ? 8 : 0)
    .padding(.bottom, inlineComposer ? 4 : 6)
    // Shadow the card alone. Shadows on its labels reduce text contrast.
    .background {
      RoundedRectangle(cornerRadius: 24).fill(Color(uiColor: .systemBackground))
        .shadow(color: .black.opacity(0.05), radius: 9, y: 3)
    }
    .overlay {
      RoundedRectangle(cornerRadius: 24).stroke(
        .primary.opacity(focused ? 0.28 : 0.14), lineWidth: 1)
    }
    .animation(motion, value: focused)
    .animation(motion, value: activeCount)
    .onChange(of: activeCount == 0) { _, empty in if empty { work = false } }
    .frame(maxWidth: 720).padding(.horizontal, 14).padding(.vertical, 8)
    .frame(maxWidth: .infinity).background(Color(uiColor: .systemBackground))
    .overlay(alignment: .top) {
      LinearGradient(
        colors: [.clear, Color(uiColor: .systemBackground)], startPoint: .top, endPoint: .bottom
      )
      .frame(height: 12).offset(y: -12).allowsHitTesting(false)
    }
  }

  @ViewBuilder func retryButtons(compact: Bool = false) -> some View {
    Button(action: submit) {
      Text(compact ? "Retry" : "Retry submission")
        .font(size.needsCompactControls ? .caption2 : .body).lineLimit(compact ? 1 : 2)
        .minimumScaleFactor(compact ? 0.7 : 1)
        .accessibilityLabel("Retry submission")
        .fixedSize(horizontal: false, vertical: true)
        .foregroundStyle(scheme == .dark ? Color.black : Color.white)
    }
    .buttonStyle(.borderedProminent).tint(.docsAccent)
    .buttonBorderShape(size.isAccessibilitySize ? .roundedRectangle(radius: 18) : .capsule)
    .controlSize(size.needsCompactControls ? .regular : .large)
    Button {
      dismissPending = true
    } label: {
      Text("Dismiss").font(size.needsCompactControls ? .caption2 : .body)
        .lineLimit(1).minimumScaleFactor(0.75)
        .foregroundStyle(Color.primary.opacity(0.72))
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

private struct RepositoryField: View {
  @Binding var repo: String
  @Binding var editing: Bool
  let compact: Bool
  let submit: () -> Void
  @Environment(\.dynamicTypeSize) private var size
  @FocusState private var active: Bool

  private var prompt: String {
    if compact { return "Public GitHub URL" }
    return size >= .xxLarge ? "URL" : "https://github.com/owner/repo"
  }

  var body: some View {
    // Go submits a single line. Show the entire address after closing
    // the keyboard and make the address itself the edit button.
    if !repo.isEmpty && !editing {
      HStack(alignment: .top, spacing: 4) {
        Button {
          editing = true
        } label: {
          Text(verbatim: repo).multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Edit repository URL").accessibilityValue(repo)
        Button {
          repo = ""
        } label: {
          Label("Clear address", systemImage: "xmark.circle.fill")
            .labelStyle(.iconOnly).font(.system(size: 19))
            .foregroundStyle(Color.primary.opacity(0.72))
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Return to the project picker")
      }
    } else {
      HStack(spacing: 4) {
        VStack {
          TextField(
            "Repository URL", text: $repo,
            prompt: Text(verbatim: prompt).foregroundStyle(Color.primary.opacity(0.72))
          )
          .focused($active)
          .onAppear { if editing { active = true } }
          .onChange(of: active) { _, value in editing = value }
          .submitLabel(.go).onSubmit(submit)
          .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
          .accessibilityLabel("Repository URL")
          .accessibilityHint("Enter the URL of a public GitHub repository")
        }
        .frame(minHeight: 48)
        .contentShape(Rectangle())
        .onTapGesture { active = true }
        if active {
          Button {
            active = false
          } label: {
            Label("Dismiss keyboard", systemImage: "keyboard.chevron.compact.down")
              .labelStyle(.iconOnly).font(.system(size: 19))
              .frame(width: 44, height: 44).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityHint("Review the full address")
        }
      }
    }
  }
}

private struct ProjectTitle: View {
  let project: String
  let compact: String

  var body: some View {
    ViewThatFits(in: .horizontal) {
      Text(project.shortName).lineLimit(1).fixedSize()
      Text(verbatim: compact).lineLimit(1)
        .truncationMode(compact.hasPrefix("…") ? .tail : .middle)
    }
  }
}

private struct MessageField: View {
  let home: Home
  @FocusState.Binding var focused: Bool
  let inline: Bool
  let valid: Bool
  @Environment(\.horizontalSizeClass) private var width
  @Environment(\.dynamicTypeSize) var size

  private var visibleLines: Int {
    if inline { return 1 }
    if size.isAccessibilitySize { return 2 }
    if width == .compact && size == .xxxLarge { return 4 }
    return 5
  }

  var body: some View {
    let placeholder = size.isAccessibilitySize ? "Message" : "Message Home"
    TextField(
      placeholder,
      text: Binding(
        get: { home.message },
        set: { home.edit(.message, text: $0) }
      ), prompt: Text(placeholder).foregroundStyle(Color.primary.opacity(0.6)), axis: .vertical
    )
    .lineLimit(1...visibleLines).focused($focused)
    .frame(minHeight: 44).padding(.top, inline || size.needsCompactControls ? 0 : 5)
    .accessibilityLabel("Message Home")
    .accessibilityIdentifier("composer").accessibilityHint(
      valid
        ? "Cloud run in " + home.timeline.project.shortName
        : "Choose a project before sending"
    )
  }
}

private struct MessageControls<Work: View>: View {
  let home: Home
  @FocusState.Binding var focused: Bool
  let inline: Bool
  let destination: String
  let chooseProject: () -> Void
  let submit: () -> Void
  @ViewBuilder let work: () -> Work
  @Environment(\.dynamicTypeSize) var size

  var body: some View {
    // Keep the editor mounted across rotation and focus changes.
    let valid = home.valid
    let layout =
      inline
      ? AnyLayout(HStackLayout(spacing: 12))
      : AnyLayout(VStackLayout(spacing: size.editorSpacing))
    layout {
      MessageField(home: home, focused: $focused, inline: inline, valid: valid)
      HStack(spacing: 8) {
        work()
        Button {
          chooseProject()
        } label: {
          HStack(spacing: 5) {
            if valid {
              ProjectTitle(project: home.timeline.project, compact: destination)
            } else {
              Text("Choose project").lineLimit(2)
            }
            Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
          }.font(inline && !size.needsCompactControls ? .footnote : size.controlFont)
            .foregroundStyle(.primary.opacity(0.7)).frame(minHeight: 44)
        }.accessibilityLabel(valid ? home.timeline.project.shortName : "Choose project")
          .accessibilityHint("Choose a public GitHub repository").accessibilityIdentifier(
            "projectPicker"
          )
          .frame(
            minWidth: inline && size.isAccessibilitySize ? 176 : nil,
            maxWidth: inline ? 190 : nil)
        if inline {
          Button {
            focused = false
          } label: {
            Label("Dismiss keyboard", systemImage: "keyboard.chevron.compact.down")
              .labelStyle(.iconOnly).font(.system(size: 19))
              .frame(width: 44, height: 44).contentShape(Rectangle())
          }
        } else {
          Spacer(minLength: 0)
        }
        SendButton(home: home, valid: valid, action: valid ? submit : chooseProject)
      }
    }
  }
}

// Keep keystroke updates inside the field and send button.
private struct SendButton: View {
  let home: Home
  let valid: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Label(
        valid ? "Send cloud run" : "Choose project before sending",
        systemImage: valid ? "arrow.up.circle.fill" : "plus.circle.fill"
      )
      .labelStyle(.iconOnly).font(.system(size: 34))
      .frame(width: 44, height: 44).contentShape(Rectangle())
    }
    .tint(.docsAccent)
    .disabled(home.message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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
          if let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String,
            !version.isEmpty
          {
            LabeledContent("Version", value: version)
          }
          Link("Nuanced", destination: URL(string: "https://nuanced.dev")!)
          Link("Source on GitHub", destination: URL(string: "https://github.com/nuanced-dev/mew")!)
        } header: {
          Text("About")
        } footer: {
          Text(
            "Mew is the harness for serious engineering work. Open source under the MIT license (Nuanced artwork excluded); cloud runs use Nuanced Cloud."
          )
        }
        Section {
          Button("Sign out", role: .destructive) { signingOut = true }.disabled(home.busy)
        }
      }.navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Done") { dismiss() }.tint(.primary) }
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
  @Environment(\.colorScheme) private var scheme

  private var labelColor: Color {
    guard enabled else { return .primary.opacity(0.78) }
    // The dark grouped row is lighter than the Home canvas. Mix the Docs
    // accent with 25% white for text on that elevated surface.
    return scheme == .dark
      ? Color(red: 163 / 255, green: 163 / 255, blue: 244 / 255) : .docsAccent
  }

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(configuration.isPressed ? Color.primary : labelColor)
      .fontWeight(enabled ? .medium : .regular)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .contentShape(Rectangle())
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
  @Environment(\.verticalSizeClass) private var height
  let run: Run
  @Environment(\.dynamicTypeSize) private var size
  let compactProgress: Bool
  let compactPrompt: Bool
  let review: () -> Void
  let cancel: () -> Void

  // The actions always target this run in the owning workspace. Rebuilding
  // the tray or updating a different run leaves this reply unchanged.
  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.run == rhs.run && lhs.compactProgress == rhs.compactProgress
      && lhs.compactPrompt == rhs.compactPrompt
  }

  private func prompt(_ font: Font, compact: Bool) -> some View {
    let inset: CGFloat = size.needsCompactControls ? 10 : 12
    return Text(run.prompt).font(font)
      .padding(.horizontal, inset)
      .padding(.vertical, compact ? 7 : inset)
      .background(Color.docsAccent.opacity(0.12), in: .rect(cornerRadius: 16))
  }

  var body: some View {
    let compact = height == .compact && !size.needsCompactControls
    let promptFont: Font = size.needsCompactControls ? .callout : .body
    VStack(alignment: .leading, spacing: compact || compactPrompt ? 8 : 14) {
      Group {
        if compactPrompt {
          // Keep a single line at its preferred size. When the active request
          // wraps above a retry card, use the smaller style without truncating.
          ViewThatFits(in: .horizontal) {
            prompt(promptFont, compact: false).padding(.bottom, 6)
            prompt(.caption2, compact: true)
          }
        } else {
          prompt(promptFont, compact: compact)
        }
      }
      .frame(maxWidth: .infinity, alignment: .trailing)
      .padding(.leading, size.needsCompactControls ? 0 : 28)
      .textSelection(.enabled)

      if run.active {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: compactProgress ? 8 : 12) { liveStatus }
            .font(compactProgress ? .footnote : .body)
          if compactProgress {
            HStack(spacing: 8) {
              progress.font(.caption).lineLimit(2).minimumScaleFactor(0.85)
              Button(action: cancel) {
                Label("Cancel", systemImage: "stop.circle")
                  .labelStyle(.iconOnly).font(.system(size: 32))
                  .frame(width: 44, height: 44).contentShape(Rectangle())
              }.accessibilityHint(run.prompt)
            }
          } else if size.needsCompactControls {
            HStack(spacing: 10) {
              progress.font(.caption2).lineLimit(2).minimumScaleFactor(0.88)
              cancelButton.font(.caption2)
            }
          } else {
            VStack(alignment: .leading, spacing: 4) { liveStatus }
          }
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

  private var progress: some View {
    let message = run.progress.isEmpty ? run.status.capitalized : run.progress
    let visible =
      compactProgress || size.needsCompactControls
      ? message.split(separator: "\n").last.map(String.init) ?? message : message
    return Text(visible).foregroundStyle(.primary.opacity(0.7)).frame(
      maxWidth: .infinity, alignment: .leading
    )
    .accessibilityLabel("Cloud progress for " + run.project.shortName + ", " + message)
    .accessibilityAddTraits(.updatesFrequently)
  }

  @ViewBuilder private var liveStatus: some View {
    progress
    cancelButton.font(.subheadline)
  }

  private var cancelButton: some View {
    Button(action: cancel) {
      Text("Cancel")
        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
    }
    .accessibilityHint(run.prompt).fixedSize(horizontal: true, vertical: false)
  }
}
