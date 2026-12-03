// What the planner uploads for the menu bar, and the little bit of logic that
// turns it into "ECON 100A in 25m". No planning happens here: the app and the
// nightly cloud run do that, and this only counts down.

import AppKit
import Foundation

struct FeedShow: Decodable {
    var kinds: [String]?
    var lookahead: Int?
    var maxChars: Int?
    var showLeft: Bool?
    var doneText: String?
}

struct FeedItem: Decodable {
    let d: String   // date, yyyy-mm-dd
    let s: Int      // start, minutes after midnight
    let e: Int      // end
    let t: String   // title
    let k: String   // calendar: class, work, travel, …
    let c: String?  // color, #rrggbb
    let loc: String?
    let done: Bool?
}

struct Feed: Decodable {
    let v: Int
    let tz: String
    let url: String?
    let show: FeedShow?
    let items: [FeedItem]
}

struct Slot {
    let title: String
    let kind: String
    let color: String?
    let location: String?
    let start: Date
    let end: Date
}

/// The code from Setup › Mac menu bar: where your feed lives and the key to read it.
struct Connection {
    let url: String
    let anonKey: String
    let key: String

    static func parse(_ text: String) -> Connection? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("plnr1:") else { return nil }
        var b64 = String(trimmed.dropFirst(6))
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64),
              let object = try? JSONSerialization.jsonObject(with: data),
              let dict = object as? [String: Any],
              let u = dict["u"] as? String, let a = dict["a"] as? String, let k = dict["k"] as? String,
              URL(string: u) != nil
        else { return nil }
        return Connection(url: u, anonKey: a, key: k)
    }

    var readURL: URL? {
        var base = url
        while base.hasSuffix("/") { base.removeLast() }
        return URL(string: base + "/rest/v1/rpc/menubar_read")
    }
}

struct Schedule {
    let feed: Feed
    let calendar: Calendar

    init(feed: Feed) {
        self.feed = feed
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: feed.tz) ?? .current
        self.calendar = cal
    }

    var kinds: Set<String> { Set(feed.show?.kinds ?? ["class", "key", "club", "work", "personal", "workout", "travel", "meal"]) }
    var lookahead: TimeInterval { TimeInterval(max(0, feed.show?.lookahead ?? 120) * 60) }
    var maxChars: Int { max(6, feed.show?.maxChars ?? 24) }
    var showLeft: Bool { feed.show?.showLeft ?? true }
    var doneText: String {
        let t = (feed.show?.doneText ?? "").trimmingCharacters(in: .whitespaces)
        return t.isEmpty ? "Done for the day" : t
    }

    func date(_ day: String, _ minute: Int) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var comps = DateComponents()
        comps.year = parts[0]
        comps.month = parts[1]
        comps.day = parts[2]
        comps.hour = minute / 60
        comps.minute = minute % 60
        return calendar.date(from: comps)
    }

    /// Everything that counts (your chosen calendars, not checked off), in order.
    var slots: [Slot] { slots(onlyChosen: true) }

    /// Every timed item, whatever its calendar (work blocks you've checked off excluded).
    var allSlots: [Slot] { slots(onlyChosen: false) }

    private func slots(onlyChosen: Bool) -> [Slot] {
        feed.items.compactMap { it -> Slot? in
            if it.done == true || (onlyChosen && !kinds.contains(it.k)) { return nil }
            guard let s = date(it.d, it.s), let e = date(it.d, it.e), e > s else { return nil }
            return Slot(title: it.t, kind: it.k, color: it.c, location: it.loc, start: s, end: e)
        }.sorted { $0.start < $1.start }
    }

    /// Today's work blocks whose time is over but aren't checked off. Events are
    /// done once their time passes; work counts as done only when you check it off.
    func unchecked(at now: Date) -> [Slot] {
        allSlots.filter { $0.kind == "work" && $0.end <= now && calendar.isDate($0.start, inSameDayAs: now) }
    }

    func current(at now: Date) -> Slot? {
        slots.filter { $0.start <= now && now < $0.end }.max { $0.start < $1.start }
    }

    func next(after now: Date) -> Slot? {
        slots.first { $0.start > now }
    }

    /// The menu bar text, and which item it's about:
    /// 1. what's on now, else the next thing today (your chosen calendars first,
    ///    then any calendar, so a meal still left means the day isn't over);
    /// 2. work blocks whose time passed but aren't checked off;
    /// 3. otherwise the "done for the day" text.
    func status(at now: Date) -> (text: String, slot: Slot?, done: Bool) {
        for pool in [slots, allSlots] {
            if let cur = pool.filter({ $0.start <= now && now < $0.end }).max(by: { $0.start < $1.start }) {
                let name = short(cur.title)
                return (showLeft ? "\(name) · \(duration(cur.end.timeIntervalSince(now))) left" : name, cur, false)
            }
            if let nxt = pool.first(where: { $0.start > now }), calendar.isDate(nxt.start, inSameDayAs: now) {
                return ("\(short(nxt.title)) in \(duration(nxt.start.timeIntervalSince(now)))", nxt, false)
            }
        }
        let left = unchecked(at: now).count
        if left > 0 { return ("\(left) block\(left == 1 ? "" : "s") to check off", nil, false) }
        return (doneText, nil, true)
    }

    func remainingToday(at now: Date) -> [Slot] {
        allSlots.filter { calendar.isDate($0.start, inSameDayAs: now) && $0.end > now }
    }

    /// The next day that has anything on it, and its items.
    func nextDay(after now: Date) -> (day: Date, slots: [Slot])? {
        let later = slots.filter { $0.start > now && !calendar.isDate($0.start, inSameDayAs: now) }
        guard let first = later.first else { return nil }
        return (first.start, later.filter { calendar.isDate($0.start, inSameDayAs: first.start) })
    }

    func dayLabel(_ day: Date, now: Date) -> String {
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(day, inSameDayAs: tomorrow) {
            return "Tomorrow"
        }
        return formatter("EEEE").string(from: day)
    }

    func range(_ slot: Slot) -> String {
        "\(formatter("h:mm").string(from: slot.start))–\(formatter("h:mm a").string(from: slot.end))"
    }

    func short(_ title: String) -> String {
        guard title.count > maxChars else { return title }
        return String(title.prefix(maxChars - 1)).trimmingCharacters(in: .whitespaces) + "…"
    }

    private func formatter(_ format: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = calendar.timeZone
        f.dateFormat = format
        return f
    }
}

/// 25m, 1h, 1h 20m. Rounds up, so it never says "in 0m".
func duration(_ seconds: TimeInterval) -> String {
    let m = max(1, Int((seconds / 60).rounded(.up)))
    if m < 60 { return "\(m)m" }
    return m % 60 == 0 ? "\(m / 60)h" : "\(m / 60)h \(m % 60)m"
}

extension NSColor {
    convenience init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(srgbRed: CGFloat((v >> 16) & 0xff) / 255,
                  green: CGFloat((v >> 8) & 0xff) / 255,
                  blue: CGFloat(v & 0xff) / 255,
                  alpha: 1)
    }
}

/// A small colored dot, matching the course or calendar color in the app.
func dotImage(_ hex: String?, size: CGFloat = 9) -> NSImage {
    let color = hex.flatMap { NSColor(hex: $0) } ?? NSColor.secondaryLabelColor
    return NSImage(size: NSSize(width: size, height: size), flipped: false) { rect in
        color.setFill()
        NSBezierPath(ovalIn: rect.insetBy(dx: 0.5, dy: 0.5)).fill()
        return true
    }
}
