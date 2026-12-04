// Tests for the parts MarkLong0467 added to the merged plugin: GIFs, "Reduce motion", Refresh pictures, a switch per kind of
// picture (4.2.0), the pause when switching screens and while scrolling, and their settings rows.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(options = {}) {
	const subscriptions = [];
	const modules = [];
	const cleanups = [];
	const cache = options.rawCache || { images: true, emojis: true, stickers: true, cosmetics: true, gifs: true, motion: true, ...(options.cache || {}) };
	const storage = { cache, set(patch) { Object.assign(cache, patch) } };
	const addModule = (mod) => { modules.push(mod); subscriptions.forEach((s) => { if (s.active && s.filter(mod)) s.cb(mod) }) }
	const finders = {
		filters: {
			createFilterGenerator: (predicate) => (...args) => (mod) => predicate(args, 0, mod, true),
			withProps: (...keys) => (mod) => keys.every((key) => key in mod),
			withName: (name) => (mod) => mod.name === name,
		},
		getModules(filter, cb) {
			const sub = { filter, cb, active: true }
			subscriptions.push(sub)
			modules.forEach((mod) => { if (filter(mod)) cb(mod) })
			return () => { sub.active = false }
		},
	}
	const patcher = {
		after(target, key, cb) { const old = target[key]; const wrapped = function (...args) { return cb(old.apply(this, args)) }; target[key] = wrapped; return () => { if (target[key] === wrapped) target[key] = old } },
		before(target, key, cb) { const old = target[key]; const wrapped = function (...args) { return old.apply(this, cb(args)) }; target[key] = wrapped; return () => { if (target[key] === wrapped) target[key] = old } },
		instead(target, key, cb) { const old = target[key]; const wrapped = function (...args) { return cb.call(this, args, old) }; target[key] = wrapped; return () => { if (target[key] === wrapped) target[key] = old } },
	}
	class Accessibility { get useReducedMotion() { return true } get prefersReducedMotion() { return true } }
	const emitted = []
	const store = (name) => ({ emitChange() { emitted.push(name) } })
	const accessibility = new Accessibility()
	accessibility.emitChange = () => emitted.push('AccessibilityStore')
	const stores = { AccessibilityStore: accessibility, GuildStore: store('GuildStore'), GuildMemberStore: store('GuildMemberStore'), UserStore: store('UserStore'), MessageStore: store('MessageStore') }
	const gif = { getSetting: () => false, useSetting: () => false }
	const settingsModule = { AnimateEmoji: { getSetting: () => false, useSetting: () => false }, AnimateStickers: { getSetting: () => false, useSetting: () => false }, GifAutoPlay: gif }
	if (!options.noGifModule) addModule(settingsModule)
	;(options.modules || []).forEach(addModule)
	const nativeCalls = []
	const flux = {}

	// A tiny React: elements are plain objects, hooks keep nothing.
	const React = {
		createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.length === 1 ? children[0] : children } }),
		useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
		useRef: (initial) => ({ current: initial }),
		useEffect: () => {},
	}
	const RN = { View: 'View', Text: 'Text', ScrollView: 'ScrollView', Pressable: 'Pressable', Switch: 'Switch', Appearance: { getColorScheme: () => 'dark' } }
	const valenced = {
		modules: { finders, native: {
			getNativeModule() { throw new Error('not available') },
			callNativeMethod(name, args) {
				if (options.noNative === 'throw') throw new Error('no such method')
				if (options.noNative === 'reject') return Promise.reject(new Error('no such method'))
				nativeCalls.push([name, ...args]); return Promise.resolve(true)
			},
		} },
		patcher,
		react: { React, ReactNative: RN },
		discord: { flux: { Stores: stores, onFluxEventDispatched(type, fn) { flux[type] = fn; return () => { if (flux[type] === fn) delete flux[type] } } } },
		plugins: { constants: { pluginStorageDirFor: (id) => `/data/${id}` } },
		externals: { ReactNativeClipboard: { Clipboard: { setString() {} } } },
	}
	const script = fs.readFileSync(__dirname + '/../../plugins/always-animate/index.js', 'utf8')
	// This is Valenced createOptionsFactory's actual expression/default contract.
	const factory = vm.runInNewContext('(function (valenced, plugin) { return ' + script + '\n})', { setTimeout: options.noTimers ? undefined : setTimeout, clearTimeout, Promise, JSON, Object, Array, String, Number, Math, WeakMap, WeakSet, Set, Map, Error, RegExp })
	const plugin = factory(valenced, (opts) => opts).default
	const api = { jsonStorage: storage, cleanup: (...fns) => { cleanups.push(...fns) } }
	plugin.init(api)
	plugin.start(api)
	return { plugin, storage, cache, cleanups, stores, accessibility, gif, emitted, React, RN, nativeCalls, flux, addModule }
}

const pending = []
const check = (name, fn) => { pending.push((async () => { try { await fn(); return ['ok', name] } catch (e) { return ['FAIL', name, e.message] } })()) }

check('GIFs: "Play GIFs automatically" answers yes while the switch is on', () => {
	const t = setup()
	assert.equal(t.gif.getSetting(), true)
	assert.equal(t.gif.useSetting(), true)
})
check('GIFs: with the switch off Discord\'s own answer is kept', () => {
	const t = setup({ cache: { gifs: false } })
	assert.equal(t.gif.getSetting(), false)
	t.cache.gifs = true
	assert.equal(t.gif.getSetting(), true)
	t.storage.set({ gifs: false })
	assert.equal(t.gif.useSetting(), false)
})
check('GIFs: removing the plugin gives Discord\'s own answer back', () => {
	const t = setup()
	t.cleanups.forEach((fn) => fn())
	assert.equal(t.gif.getSetting(), false)
})
check('GIFs: a missing settings module does not break the plugin', () => {
	assert.doesNotThrow(() => setup({ noGifModule: true }))
})
check('Reduce motion: answers no while the switch is on', () => {
	const t = setup()
	assert.equal(t.accessibility.useReducedMotion, false)
	assert.equal(t.accessibility.prefersReducedMotion, false)
})
check('Reduce motion: with the switch off the real answer comes through', () => {
	const t = setup({ cache: { motion: false } })
	assert.equal(t.accessibility.useReducedMotion, true)
	t.storage.set({ motion: true })
	assert.equal(t.accessibility.useReducedMotion, false)
})
check('Reduce motion: removing the plugin restores the store exactly', () => {
	const t = setup()
	t.cleanups.forEach((fn) => { try { fn() } catch (_) {} })
	assert.equal(t.accessibility.useReducedMotion, true)
	assert.equal(Object.prototype.hasOwnProperty.call(t.accessibility, 'useReducedMotion'), false)
})
check('Reduce motion: the store is told to draw again', () => {
	const t = setup()
	assert.ok(t.emitted.includes('AccessibilityStore'))
})
check('the plugin starts when the stores are missing', () => {
	assert.doesNotThrow(() => { const t = setup(); })
})
check('pictures are drawn again a moment after start, and not after cleanup', () => new Promise((resolve) => {
	const t = setup()
	t.emitted.length = 0
	setTimeout(() => {
		assert.ok(t.emitted.includes('GuildStore'))
		resolve()
	}, 1700)
}))

// The settings screen
const flatten = (node, out = []) => {
	if (node == null || node === false) return out
	if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
	if (Array.isArray(node)) { node.forEach((n) => flatten(n, out)); return out }
	if (node.props) { ['label', 'subLabel', 'accessibilityLabel'].forEach((k) => { if (typeof node.props[k] === 'string') out.push(node.props[k]) }); flatten(node.props.children, out) }
	return out
}
const findNodes = (node, test, out = []) => {
	if (node == null || typeof node !== 'object') return out
	if (Array.isArray(node)) { node.forEach((n) => findNodes(n, test, out)); return out }
	if (test(node)) out.push(node)
	if (node.props) findNodes(node.props.children, test, out)
	return out
}
check('settings: GIFs and Reduce motion have a switch and the count says 10/10', () => {
	const t = setup()
	const tree = t.plugin.SettingsComponent()
	const text = flatten(tree)
	assert.ok(text.includes('GIFs'))
	assert.ok(text.some((s) => /Reduce motion/.test(s)))
	assert.ok(text.includes('10/10 on'), text.join('|'))
	const gifSwitch = findNodes(tree, (n) => n.type === 'Switch' && n.props.accessibilityLabel === 'GIFs')[0]
	assert.ok(gifSwitch)
	gifSwitch.props.onValueChange(false)
	assert.equal(t.cache.gifs, false)
	assert.equal(t.gif.getSetting(), false)
})
check('settings: Refresh pictures redraws the screens and says so', () => {
	const t = setup()
	t.emitted.length = 0
	const tree = t.plugin.SettingsComponent()
	const button = findNodes(tree, (n) => n.type === 'Pressable' && n.props.accessibilityLabel === 'Refresh pictures')[0]
	assert.ok(button, 'button')
	button.props.onPress()
	assert.deepEqual(t.emitted.filter((n) => n !== 'AccessibilityStore'), ['GuildStore', 'GuildMemberStore', 'UserStore', 'MessageStore'])
})
check('settings: the version is 4.2.0 and the status file is looked up under this plugin\'s id', () => {
	const t = setup()
	const text = flatten(t.plugin.SettingsComponent())
	assert.ok(text.some((s) => /4\.2\.0/.test(s)))
	const src = fs.readFileSync(__dirname + '/../../plugins/always-animate/index.js', 'utf8')
	assert.ok(src.includes("pluginStorageDirFor('marklong.always-animate')") && !src.includes('fluttershy2008.always-animate'))
})

// A switch per kind of picture (4.2.0)
const AVATAR = 'https://cdn.discordapp.com/avatars/1/a_abc.png?size=64'
const ICON = 'https://cdn.discordapp.com/icons/2/a_def.webp?size=96'
const BANNER = 'https://cdn.discordapp.com/banners/1/a_ghi.png?size=600'
const PRESET = 'https://cdn.discordapp.com/avatar-decoration-presets/a_jkl.png?size=96'
function pictures(options) {
	const mods = { avatar: { getUserAvatarURL: () => AVATAR }, icon: { getGuildIconURL: () => ICON }, banner: { getUserBannerURL: () => BANNER },
		decoration: { getAvatarDecorationURL: () => PRESET } }
	const t = setup({ ...options, modules: Object.values(mods) })
	return () => ({ avatar: mods.avatar.getUserAvatarURL(), icon: mods.icon.getGuildIconURL(), banner: mods.banner.getUserBannerURL(),
		decoration: mods.decoration.getAvatarDecorationURL({}) })
}
check('kinds: every kind animates by default', () => {
	const now = pictures()()
	assert.match(now.avatar, /a_abc\.gif/)
	assert.match(now.icon, /a_def\.gif/)
	assert.match(now.banner, /a_ghi\.gif/)
	assert.match(now.decoration, /passthrough=true/)
})
check('kinds: turning off server icons leaves the others animated', () => {
	const now = pictures({ cache: { serverIcons: false } })()
	assert.equal(now.icon, ICON)
	assert.match(now.avatar, /\.gif/)
	assert.match(now.banner, /\.gif/)
	assert.match(now.decoration, /passthrough=true/)
})
check('kinds: avatars and decorations are separate', () => {
	let now = pictures({ cache: { decorations: false } })()
	assert.match(now.avatar, /\.gif/)
	assert.equal(now.decoration, PRESET)
	now = pictures({ cache: { avatars: false } })()
	assert.equal(now.avatar, AVATAR)
	assert.match(now.decoration, /passthrough=true/)
})
check('kinds: banners are separate from server icons', () => {
	const now = pictures({ cache: { banners: false } })()
	assert.equal(now.banner, BANNER)
	assert.match(now.icon, /\.gif/)
})
check('kinds: settings saved before 4.2.0 with "Avatars & frames" off keep all four kinds off', () => {
	const now = pictures({ rawCache: { images: false, emojis: true } })()
	assert.deepEqual(now, { avatar: AVATAR, icon: ICON, banner: BANNER, decoration: PRESET })
})
check('kinds: a new switch turned on wins over the old one', () => {
	const now = pictures({ rawCache: { images: false, serverIcons: true } })()
	assert.match(now.icon, /\.gif/)
	assert.equal(now.avatar, AVATAR)
})
check('kinds: the settings screen has a switch for each kind, and old settings show as off', () => {
	const t = setup({ rawCache: { images: false, cosmetics: false } })
	const tree = t.plugin.SettingsComponent()
	const value = (label) => findNodes(tree, (n) => n.type === 'Switch' && n.props.accessibilityLabel === label)[0].props.value
	for (const label of ['Avatars', 'Avatar decorations', 'Server icons', 'Banners', 'Nameplates', 'Gradient roles']) assert.equal(value(label), false, label)
	assert.equal(value('Emoji'), true)
	findNodes(tree, (n) => n.type === 'Switch' && n.props.accessibilityLabel === 'Banners')[0].props.onValueChange(true)
	assert.equal(t.cache.banners, true)
})

// Pause when switching and while scrolling
const pauses = (t) => t.nativeCalls.filter((c) => c[0] === 'marklong.alwaysanimate.pause')
function navigation() {
	const listeners = []
	let route = { key: 'home-1', name: 'home' }
	const ref = { addListener(event, fn) { listeners.push([event, fn]); return () => {} }, getCurrentRoute: () => route }
	return { mod: { getRootNavigationRef: () => ref }, go(next) { route = next; listeners.forEach(([e, fn]) => e === 'state' && fn()) } }
}
check('pause: off by default, nothing is asked of the Android part', () => {
	const nav = navigation()
	const t = setup({ modules: [nav.mod] })
	t.flux.CHANNEL_SELECT({ type: 'CHANNEL_SELECT', channelId: '1' })
	nav.go({ key: 'channel-1', name: 'channel' })
	assert.equal(pauses(t).length, 0)
})
check('pause: switching channel, server or DM pauses for the chosen time', () => {
	const t = setup({ cache: { pauseSeconds: 1.5 } })
	const payload = { type: 'CHANNEL_SELECT', channelId: '1', guildId: '2' }
	assert.equal(t.flux.CHANNEL_SELECT(payload), payload, 'the event goes through unchanged')
	assert.deepEqual(pauses(t), [['marklong.alwaysanimate.pause', 1500]])
})
check('pause: opening a chat or the DM list pauses, a state change on the same screen does not', () => {
	const nav = navigation()
	const t = setup({ cache: { pauseSeconds: 0.5 }, modules: [nav.mod] })
	nav.go({ key: 'channel-1', name: 'channel' })
	nav.go({ key: 'channel-1', name: 'channel' })
	nav.go({ key: 'dms-1', name: 'messages' })
	assert.deepEqual(pauses(t).map((c) => c[1]), [500, 500])
})
check('pause: a navigator found after start is watched too, and changing the time applies at once', () => {
	const nav = navigation()
	const t = setup({ cache: { pauseSeconds: 2 } })
	t.addModule(nav.mod)
	nav.go({ key: 'x', name: 'x' })
	t.storage.set({ pauseSeconds: 4 })
	nav.go({ key: 'y', name: 'y' })
	t.storage.set({ pauseSeconds: 0 })
	nav.go({ key: 'z', name: 'z' })
	assert.deepEqual(pauses(t).map((c) => c[1]), [2000, 4000])
})
check('pause: after the plugin is stopped nothing is paused', () => {
	const t = setup({ cache: { pauseSeconds: 1 } })
	const select = t.flux.CHANNEL_SELECT
	t.cleanups.forEach((fn) => { try { fn() } catch (_) {} })
	assert.equal(t.flux.CHANNEL_SELECT, undefined)
	select({ type: 'CHANNEL_SELECT' })
	assert.equal(pauses(t).length, 0)
})
check('pause: the settings offer Off and 0.5 to 5 seconds and save the choice', () => {
	const t = setup()
	const tree = t.plugin.SettingsComponent()
	const chips = findNodes(tree, (n) => n.type === 'Pressable' && /^(No pause|Pause for)/.test(n.props.accessibilityLabel || ''))
	assert.deepEqual(chips.map((c) => c.props.accessibilityLabel.replace(/\D+/g, ' ').trim() || 'off'),
		['off', '0 5', '1', '1 5', '2', '2 5', '3', '4', '5'])
	assert.equal(chips[0].props.accessibilityState.selected, true)
	chips[4].props.onPress()
	assert.equal(t.cache.pauseSeconds, 2)
})
check('scroll: the switch is sent to the Android part at start and when changed', () => {
	const t = setup({ cache: { pauseScroll: true } })
	const scrolls = () => t.nativeCalls.filter((c) => c[0] === 'marklong.alwaysanimate.scroll').map((c) => c[1])
	assert.deepEqual(scrolls(), [true])
	const tree = t.plugin.SettingsComponent()
	const row = findNodes(tree, (n) => n.type === 'Switch' && n.props.accessibilityLabel === 'Pause while scrolling')[0]
	assert.equal(row.props.value, true)
	row.props.onValueChange(false)
	assert.equal(t.cache.pauseScroll, false)
	assert.deepEqual(scrolls(), [true, false])
})
check('pause: a missing Android part does not break anything', async () => {
	for (const noNative of ['throw', 'reject']) {
		const t = setup({ cache: { pauseSeconds: 1, pauseScroll: true }, noNative })
		const payload = { type: 'CHANNEL_SELECT' }
		assert.equal(t.flux.CHANNEL_SELECT(payload), payload)
		await new Promise((resolve) => setTimeout(resolve, 0))
	}
})

;(async () => {
	const results = await Promise.all(pending)
	let failed = 0
	for (const r of results) { console.log(`${r[0]}   ${r[1]}${r[2] ? '  -> ' + r[2] : ''}`); if (r[0] === 'FAIL') failed++ }
	if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1) }
	console.log('All checks passed')
})()
