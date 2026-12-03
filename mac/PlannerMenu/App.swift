// Planner Menu: the planner's next event (or the current one and its time left)
// in the Mac menu bar. Reads the copy of your week the planner uploads; checks
// every 5 minutes and on wake, and keeps the last copy for when you're offline.

import AppKit

@main
struct PlannerMenuMain {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.accessory) // menu bar only, no Dock icon
        withExtendedLifetime(delegate) { app.run() }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var statusItem: NSStatusItem!
    private let menu = NSMenu()
    private let defaults = UserDefaults.standard
    private var feed: Feed?
    private var lastOK: Date?
    private var lastTry: Date?
    private var problem: String?
    private var fetching = false

    private var connection: Connection? {
        defaults.string(forKey: "code").flatMap { Connection.parse($0) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            button.imagePosition = .imageLeading
            button.font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
        }
        menu.delegate = self
        statusItem.menu = menu
        installEditMenu()

        if let saved = defaults.data(forKey: "feed") { feed = try? JSONDecoder().decode(Feed.self, from: saved) }
        lastOK = defaults.object(forKey: "feedAt") as? Date
        render()

        Timer.scheduledTimer(timeInterval: 15, target: self, selector: #selector(tick), userInfo: nil, repeats: true)
        Timer.scheduledTimer(timeInterval: 300, target: self, selector: #selector(refreshNow), userInfo: nil, repeats: true)
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(refreshNow), name: NSWorkspace.didWakeNotification, object: nil)

        if connection == nil {
            perform(#selector(askForCode), with: nil, afterDelay: 0.6)
        } else {
            refreshNow()
        }
    }

    /// Menu bar-only apps have no Edit menu, so ⌘V/⌘C/⌘X/⌘A don't reach text boxes
    /// without one. It's never shown; it just makes the shortcuts work.
    private func installEditMenu() {
        let main = NSMenu()
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        NSApp.mainMenu = main
    }

    // MARK: Fetching

    @objc func refreshNow() {
        guard let conn = connection, let url = conn.readURL else { render(); return }
        if fetching { return }
        fetching = true
        lastTry = Date()
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(conn.anonKey, forHTTPHeaderField: "apikey")
        // Older "anon" keys also go in Authorization; newer sb_publishable_ keys must not.
        if !conn.anonKey.hasPrefix("sb_") {
            req.setValue("Bearer \(conn.anonKey)", forHTTPHeaderField: "Authorization")
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["p_key": conn.key])
        URLSession.shared.dataTask(with: req) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let failure = error?.localizedDescription
            Task { @MainActor [weak self] in
                self?.received(data: data, status: status, failure: failure)
            }
        }.resume()
    }

    private func received(data: Data?, status: Int, failure: String?) {
        fetching = false
        defer { render() }
        if failure != nil {
            problem = "Offline: showing your last copy"
            return
        }
        guard status == 200, let data = data else {
            problem = status == 404
                ? "Database not set up for the menu bar (run supabase/schema.sql)"
                : "Couldn't update (error \(status))"
            return
        }
        let text = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if text.isEmpty || text == "null" {
            problem = "Not connected: turned off in the app, or the code was replaced"
            feed = nil
            defaults.removeObject(forKey: "feed")
            return
        }
        do {
            feed = try JSONDecoder().decode(Feed.self, from: data)
            defaults.set(data, forKey: "feed")
            lastOK = Date()
            defaults.set(lastOK, forKey: "feedAt")
            problem = nil
        } catch {
            problem = "Couldn't read the update"
        }
    }

    // MARK: Menu bar text

    @objc func tick() { render() }

    private func render() {
        guard let button = statusItem?.button else { return }
        var text = ""
        var slot: Slot?
        var done = false
        var toCheck = false
        if connection != nil, let feed = feed {
            let schedule = Schedule(feed: feed)
            let status = schedule.status(at: Date())
            text = status.text
            slot = status.slot
            done = status.done
            toCheck = slot == nil && !done && !status.text.isEmpty
            if let s = slot {
                button.toolTip = "\(s.title)\n\(schedule.range(s))" + (s.location.map { " · \($0)" } ?? "")
            } else {
                button.toolTip = "Planner"
            }
        }
        if let s = slot {
            button.image = dotImage(s.color)
            button.title = " " + text
        } else {
            let symbol = toCheck && problem == nil
                ? "checklist"
                : done && problem == nil
                ? "checkmark.circle"
                : (problem == nil && connection != nil) ? "calendar" : "calendar.badge.exclamationmark"
            let image = NSImage(systemSymbolName: symbol, accessibilityDescription: "Planner")
                ?? NSImage(systemSymbolName: "calendar", accessibilityDescription: "Planner")
            image?.isTemplate = true
            button.image = image
            button.title = (done || toCheck) ? " " + text : ""
        }
    }

    // MARK: The dropdown

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let now = Date()

        if connection == nil {
            menu.addItem(label("Not connected"))
            menu.addItem(label("Copy the code from Setup › Mac menu bar"))
        } else if let feed = feed {
            let schedule = Schedule(feed: feed)
            let current = schedule.current(at: now)
            let unchecked = schedule.unchecked(at: now)
            if !unchecked.isEmpty {
                menu.addItem(heading("To check off"))
                for s in unchecked { menu.addItem(slotItem(s, schedule: schedule, isNow: false)) }
                menu.addItem(.separator())
            }
            menu.addItem(heading("Today"))
            let today = schedule.remainingToday(at: now)
            if today.isEmpty { menu.addItem(label(unchecked.isEmpty ? schedule.doneText : "Nothing else scheduled")) }
            for s in today { menu.addItem(slotItem(s, schedule: schedule, isNow: s.start == current?.start && s.title == current?.title)) }
            if let next = schedule.nextDay(after: now) {
                menu.addItem(.separator())
                menu.addItem(heading(schedule.dayLabel(next.day, now: now)))
                for s in next.slots.prefix(4) { menu.addItem(slotItem(s, schedule: schedule, isNow: false)) }
                if next.slots.count > 4 { menu.addItem(label("+\(next.slots.count - 4) more")) }
            }
        } else {
            menu.addItem(label(problem ?? "Loading…"))
        }

        menu.addItem(.separator())
        if connection != nil { menu.addItem(label(statusLine(now))) }
        menu.addItem(action("Refresh Now", #selector(refreshNow), key: "r"))
        menu.addItem(action("Open Planner", #selector(openPlanner), key: "o"))
        menu.addItem(action(connection == nil ? "Paste Connection Code…" : "Change Connection Code…", #selector(askForCode)))
        let login = action("Open at Login", #selector(toggleLogin))
        login.state = LoginItem.isOn ? .on : .off
        menu.addItem(login)
        menu.addItem(.separator())
        menu.addItem(action("Quit Planner Menu", #selector(quit), key: "q"))

        // Opening the menu is a good moment to check for changes.
        if lastTry == nil || now.timeIntervalSince(lastTry!) > 60 { refreshNow() }
    }

    private func statusLine(_ now: Date) -> String {
        if let p = problem { return p }
        guard let ok = lastOK else { return "Not updated yet" }
        if now.timeIntervalSince(ok) < 60 { return "Updated just now" }
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .short
        return "Updated " + f.localizedString(for: ok, relativeTo: now)
    }

    private func slotItem(_ s: Slot, schedule: Schedule, isNow: Bool) -> NSMenuItem {
        var text = "\(schedule.range(s))   \(s.title)"
        if let loc = s.location, !loc.isEmpty { text += " · \(loc)" }
        let item = NSMenuItem(title: text, action: #selector(openPlanner), keyEquivalent: "")
        item.target = self
        item.image = dotImage(s.color)
        if isNow {
            item.attributedTitle = NSAttributedString(
                string: "Now  " + text,
                attributes: [.font: NSFont.boldSystemFont(ofSize: NSFont.systemFontSize)])
        }
        return item
    }

    private func heading(_ text: String) -> NSMenuItem {
        let item = NSMenuItem(title: text, action: nil, keyEquivalent: "")
        item.attributedTitle = NSAttributedString(
            string: text.uppercased(),
            attributes: [.font: NSFont.systemFont(ofSize: NSFont.smallSystemFontSize, weight: .semibold),
                         .foregroundColor: NSColor.secondaryLabelColor])
        item.isEnabled = false
        return item
    }

    private func label(_ text: String) -> NSMenuItem {
        let item = NSMenuItem(title: text, action: nil, keyEquivalent: "")
        item.isEnabled = false
        return item
    }

    private func action(_ title: String, _ selector: Selector, key: String = "") -> NSMenuItem {
        let item = NSMenuItem(title: title, action: selector, keyEquivalent: key)
        item.target = self
        return item
    }

    // MARK: Actions

    @objc func openPlanner() {
        guard let s = feed?.url, let url = URL(string: s + "#today") else {
            alert("Open the planner once with the menu bar turned on, then try again.")
            return
        }
        NSWorkspace.shared.open(url)
    }

    @objc func askForCode() {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = "Paste your connection code"
        a.informativeText = "In the planner: Setup › Mac menu bar › Copy code."
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 340, height: 24))
        field.placeholderString = "plnr1:…"
        if let clip = NSPasteboard.general.string(forType: .string), Connection.parse(clip) != nil {
            field.stringValue = clip.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        a.accessoryView = field
        a.addButton(withTitle: "Connect")
        a.addButton(withTitle: "Cancel")
        a.window.initialFirstResponder = field
        guard a.runModal() == .alertFirstButtonReturn else { return }
        var code = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        // Left empty but the code is on the clipboard (copied while this was open): use it.
        if code.isEmpty, let clip = NSPasteboard.general.string(forType: .string), Connection.parse(clip) != nil {
            code = clip.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        guard Connection.parse(code) != nil else {
            alert("That isn't a connection code. It starts with plnr1: (Setup › Mac menu bar › Copy code).")
            return
        }
        defaults.set(code, forKey: "code")
        feed = nil
        problem = nil
        lastOK = nil
        defaults.removeObject(forKey: "feed")
        refreshNow()
    }

    @objc func toggleLogin() {
        do {
            try LoginItem.set(!LoginItem.isOn)
        } catch {
            alert("Couldn't change Open at Login: \(error.localizedDescription)")
        }
    }

    @objc func quit() { NSApp.terminate(nil) }

    private func alert(_ text: String) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = text
        a.runModal()
    }
}

/// Open at Login, done the plain way: a small launch file in ~/Library/LaunchAgents.
enum LoginItem {
    static let label = "com.carter.plannermenu"

    static var plistURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/\(label).plist")
    }

    static var isOn: Bool { FileManager.default.fileExists(atPath: plistURL.path) }

    static func set(_ on: Bool) throws {
        if on {
            let plist: [String: Any] = [
                "Label": label,
                "ProgramArguments": ["/usr/bin/open", "-a", Bundle.main.bundlePath],
                "RunAtLoad": true,
            ]
            try FileManager.default.createDirectory(
                at: plistURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
            try data.write(to: plistURL)
        } else if isOn {
            try FileManager.default.removeItem(at: plistURL)
        }
    }
}
