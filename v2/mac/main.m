#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>

static NSString *const DisabledKey = @"DisableTaskShortcut";
static NSString *const ShortcutLabel = @"全局新建待办　⌃⌥⌘T";
static const UInt32 Modifiers = controlKey | optionKey | cmdKey;
static const EventHotKeyID ShortcutID = { 'LWB2', 1 };

typedef NS_ENUM(NSInteger, Destination) { Today, Task, Log, Batch, Assistant, DestinationCount };
static NSString *const Titles[] = { @"今日", @"新建待办", @"记日志", @"批量录入", @"问 Agent" };
static NSString *const Symbols[] = { @"calendar", @"plus.square", @"square.and.pencil", @"list.bullet", @"sparkles" };
static NSString *const Queries[] = { @"", @"?capture=task", @"?capture=log", @"?capture=batch", @"?ask=1" };

static NSURL *Link(NSInteger destination) {
    if (destination < 0 || destination >= DestinationCount) return nil;
    return [NSURL URLWithString:[@"http://127.0.0.1:58102/#/today" stringByAppendingString:Queries[destination]]];
}

static void Open(NSInteger destination) {
    NSURL *url = Link(destination);
    if (url && ![NSWorkspace.sharedWorkspace openURL:url]) {
        NSAlert *alert = [NSAlert new];
        alert.messageText = @"无法打开默认浏览器";
        alert.informativeText = [@"请在浏览器中打开 " stringByAppendingString:url.absoluteString];
        [alert addButtonWithTitle:@"知道了"];
        [alert runModal];
    }
}

// 系统组合先让行。其他应用的快捷键不能穷举，始终使用非独占注册。
typedef OSStatus (^RegisterBlock)(UInt32, UInt32, OptionBits);
static OSStatus TryShortcut(NSArray<NSDictionary *> *shortcuts, RegisterBlock attempt) {
    if (!shortcuts) return paramErr;
    for (NSDictionary *entry in shortcuts) {
        if ([entry[(__bridge NSString *)kHISymbolicHotKeyEnabled] boolValue] &&
            [entry[(__bridge NSString *)kHISymbolicHotKeyCode] unsignedIntValue] == kVK_ANSI_T &&
            [entry[(__bridge NSString *)kHISymbolicHotKeyModifiers] unsignedIntValue] == Modifiers)
            return eventHotKeyExistsErr;
    }
    return attempt(kVK_ANSI_T, Modifiers, kEventHotKeyNoOptions);
}

static NSString *ShortcutTitle(OSStatus result) {
    if (result == eventHotKeyExistsErr) return @"⌃⌥⌘T 已占用，点按重试";
    return result == noErr ? ShortcutLabel : @"⌃⌥⌘T 未启用，点按重试";
}

// 只处理已注册组合的松开事件，长按时不重复打开浏览器。
static OSStatus HandleShortcut(EventHandlerCallRef next, EventRef event, void *data) {
    EventHotKeyID key;
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL, sizeof key, NULL, &key) ||
        key.signature != ShortcutID.signature || key.id != ShortcutID.id)
        return eventNotHandledErr;
    Open(Task);
    return noErr;
}

@interface MenuAgent : NSObject <NSApplicationDelegate> {
    NSStatusItem *_status;
    NSMenuItem *_toggle;
    EventHandlerRef _handler;
    EventHotKeyRef _shortcut;
}
@end

@implementation MenuAgent
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    _status = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    NSStatusBarButton *button = _status.button;
    NSImage *mark = [NSImage imageNamed:@"StatusTemplate"];
    mark.size = NSMakeSize(19,19);
    mark.template = YES;
    button.image = mark ?: [NSImage imageWithSystemSymbolName:@"sparkles" accessibilityDescription:@"个人工作台"];
    if (!button.image) button.title = @"工作台";
    button.toolTip = @"个人工作台";
    _status.menu = [self buildMenu];
    if (![NSUserDefaults.standardUserDefaults boolForKey:DisabledKey]) [self enableShortcut];
}

- (NSMenu *)buildMenu {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"个人工作台"];
    for (NSInteger i = 0; i < DestinationCount; i++) {
        NSMenuItem *item = [menu addItemWithTitle:Titles[i] action:@selector(openItem:) keyEquivalent:@""];
        item.target = self;
        item.tag = i;
        item.image = [NSImage imageWithSystemSymbolName:Symbols[i] accessibilityDescription:nil];
    }
    [menu addItem:NSMenuItem.separatorItem];
    _toggle = [menu addItemWithTitle:ShortcutLabel action:@selector(toggleShortcut:) keyEquivalent:@""];
    _toggle.target = self;
    [menu addItem:NSMenuItem.separatorItem];
    NSMenuItem *quit = [menu addItemWithTitle:@"退出助手" action:@selector(terminate:) keyEquivalent:@""];
    quit.target = NSApp;
    quit.toolTip = @"工作台后台服务将继续运行";
    return menu;
}

- (void)openItem:(NSMenuItem *)sender {
    Open(sender.tag);
}

- (void)enableShortcut {
    CFArrayRef keys = NULL;
    OSStatus result = CopySymbolicHotKeys(&keys);
    NSArray *symbols = CFBridgingRelease(keys);
    if (result == noErr) {
        result = TryShortcut(symbols, ^OSStatus(UInt32 code, UInt32 mods, OptionBits flags) {
            EventTypeSpec type = { kEventClassKeyboard, kEventHotKeyReleased };
            OSStatus error = InstallApplicationEventHandler(HandleShortcut, 1, &type, NULL, &self->_handler);
            if (error) return error;
            return RegisterEventHotKey(code, mods, ShortcutID, GetApplicationEventTarget(), flags, &self->_shortcut);
        });
    }
    if (result != noErr) [self disableShortcut];
    _toggle.state = _shortcut ? NSControlStateValueOn : NSControlStateValueOff;
    _toggle.title = ShortcutTitle(result);
    _toggle.toolTip = _shortcut ? @"点按关闭全局快捷键" : @"可继续从菜单栏新建待办";
}

- (void)disableShortcut {
    if (_shortcut) UnregisterEventHotKey(_shortcut);
    if (_handler) RemoveEventHandler(_handler);
    _handler = NULL;
    _shortcut = NULL;
    _toggle.state = NSControlStateValueOff;
    _toggle.title = ShortcutLabel;
    _toggle.toolTip = @"点按启用全局快捷键";
}

- (void)toggleShortcut:(id)sender {
    if (_shortcut) [self disableShortcut];
    else [self enableShortcut];
    [NSUserDefaults.standardUserDefaults setBool:!_shortcut forKey:DisabledKey];
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    [self disableShortcut];
}
@end

// 自检在创建 NSApplication 之前完成，不注册快捷键，不读写偏好，不打开浏览器。
static int SelfTest(void) {
    NSArray *entries = @[
        @[@"今日", @"http://127.0.0.1:58102/#/today"],
        @[@"新建待办", @"http://127.0.0.1:58102/#/today?capture=task"],
        @[@"记日志", @"http://127.0.0.1:58102/#/today?capture=log"],
        @[@"批量录入", @"http://127.0.0.1:58102/#/today?capture=batch"],
        @[@"问 Agent", @"http://127.0.0.1:58102/#/today?ask=1"]
    ];
    MenuAgent *agent = [MenuAgent new];
    NSMenu *menu = [agent buildMenu];
    if (entries.count != DestinationCount || Link(-1) || Link(DestinationCount) ||
        [menu itemWithTitle:@"退出助手"].action != @selector(terminate:) ||
        [menu itemWithTitle:ShortcutLabel].action != @selector(toggleShortcut:)) return 1;
    for (NSInteger i = 0; i < DestinationCount; i++) {
        NSMenuItem *item = [menu itemAtIndex:i];
        if (item.target != agent || item.action != @selector(openItem:) ||
            ![item.title isEqual:entries[i][0]] || ![Link(item.tag).absoluteString isEqual:entries[i][1]]) return 2;
    }
    __block int calls = 0;
    RegisterBlock attempt = ^OSStatus(UInt32 code, UInt32 mods, OptionBits flags) {
        calls++;
        if (flags != kEventHotKeyNoOptions || code != kVK_ANSI_T || mods != (controlKey | optionKey | cmdKey))
            return paramErr;
        return noErr;
    };
    NSMutableDictionary *taken = [@{
        (__bridge NSString *)kHISymbolicHotKeyEnabled: @YES,
        (__bridge NSString *)kHISymbolicHotKeyCode: @(kVK_ANSI_T),
        (__bridge NSString *)kHISymbolicHotKeyModifiers: @(Modifiers)
    } mutableCopy];
    if (TryShortcut(@[taken], attempt) != eventHotKeyExistsErr || TryShortcut(nil, attempt) == noErr || calls) return 3;
    taken[(__bridge NSString *)kHISymbolicHotKeyEnabled] = @NO;
    if (TryShortcut(@[taken], attempt) != noErr || calls != 1) return 4;
    OSStatus collision = TryShortcut(@[], ^OSStatus(UInt32 code, UInt32 mods, OptionBits flags) {
        return eventHotKeyExistsErr;
    });
    if (![ShortcutTitle(collision) containsString:@"已占用"] || ![ShortcutTitle(paramErr) containsString:@"重试"]) return 5;
    puts("菜单地址、无效入口、系统冲突、非独占注册策略和失败提示自检通过。");
    return 0;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc == 2 && !strcmp(argv[1], "--self-test")) return SelfTest();
        if (argc > 1 && !strncmp(argv[1], "--", 2)) return 64;
        NSApplication *app = NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) MenuAgent *agent = [MenuAgent new];
        app.delegate = agent;
        [app run];
    }
    return 0;
}
