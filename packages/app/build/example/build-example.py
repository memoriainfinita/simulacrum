# SPDX-License-Identifier: GPL-3.0-or-later
"""Writes the built-in example, src/example/this-is-not-a-test.json, from its
media (make-media.py, run first) and the scene described below: sizes, hashes
and durations are read from the files. Run from anywhere:

    python packages/app/build/example/build-example.py
"""
import json, subprocess, hashlib
from pathlib import Path
APP = Path(__file__).resolve().parents[2]
A = APP / 'public/example/assets'
T = lambda s: [{'text': s}]

def media(id, name, kind, file):
    p = A / file
    m = {'id': id, 'name': name, 'kind': kind, 'file': f'assets/{file}'}
    if kind in ('sound', 'video'):
        out = subprocess.run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(p)],capture_output=True,text=True,check=True).stdout
        m['durationUs'] = round(float(out) * 1e6)
    if kind in ('image', 'video'):
        out = subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0',str(p)],capture_output=True,text=True,check=True).stdout.strip().split(',')
        m['width'], m['height'] = int(out[0]), int(out[1])
    b = p.read_bytes()
    m['bytes'] = len(b); m['hash'] = hashlib.sha256(b).hexdigest()
    return m

MEDIA = [
    media('m-leo', 'Leo', 'image', 'leo.png'),
    media('m-maya', 'Maya', 'image', 'maya.png'),
    media('m-show', 'Night Waters', 'video', 'show.webm'),
    media('m-bars', 'Colour bars', 'image', 'bars.png'),
    media('m-emergency', 'Emergency broadcast', 'image', 'emergency.png'),
    media('m-ring', 'Ringtone', 'sound', 'ring.ogg'),
    media('m-ping', 'Message', 'sound', 'ping.ogg'),
    media('m-alert', 'Alert tone', 'sound', 'alert.ogg'),
    media('m-tone', 'Test tone', 'sound', 'test-tone.ogg'),
    media('m-ended', 'Call ended', 'sound', 'call-ended.ogg'),
]

def r(id, event, actions, condition=None, name=None):
    x = {'id': id}
    if name: x['name'] = name
    x['event'] = event
    if condition: x['condition'] = condition
    x['actions'] = actions
    return x

def el(id, type, frame, rules=(), **kw):
    x = {'id': id, 'frame': dict(zip('xywh', frame)), 'rules': list(rules), 'type': type}
    x.update(kw); return x

def screen(id, name, elements, rules=(), kind='normal'):
    return {'id': id, 'name': name, 'kind': kind, 'mode': 'build', 'elements': elements, 'rules': list(rules)}

tap = {'type': 'tap'}
go = lambda s, fade=False: {'type': 'goTo', 'screenId': s, **({'transition': {'type': 'fade', 'durationUs': 300000}} if fade else {})}
# A broadcast cuts, it does not fade.
cut = lambda s: {'type': 'goTo', 'screenId': s, 'transition': {'type': 'none'}}
send = lambda m: {'type': 'sendMessage', 'messageId': m}
play = lambda m, loop=False: {'type': 'playSound', 'mediaId': m, 'loop': loop}
stop = {'type': 'stopSound'}
setv = lambda v, val: {'type': 'setVariable', 'variableId': v, 'value': val}
on = lambda s: {'type': 'onScreen', 'screenId': s}
anyon = lambda *ss: {'type': 'any', 'of': [on(s) for s in ss]}
eq = lambda v, val: {'type': 'compare', 'variableId': v, 'op': 'eq', 'value': val}
iff = lambda c, then, els: {'type': 'if', 'condition': c, 'then': then, 'else': els}
got = lambda m: {'type': 'messageReceived', 'messageId': m}
changed = lambda v: {'type': 'variableChanged', 'variableId': v}
after = lambda us: {'type': 'screenTime', 'atUs': us}
shown = {'type': 'screenShown'}

def header(p, contact, avatar, call_rule):
    return [
        el(f'e-{p}-bar', 'shape', (0, 47, 390, 64), style={'background': 'color.surface'}),
        el(f'e-{p}-avatar', 'image', (16, 57, 44, 44), mediaId=avatar, style={'radius': '22'}),
        el(f'e-{p}-name', 'text', (72, 67, 200, 28), content=T(contact), style={'font': 'typography.heading', 'color': 'color.text'}),
        el(f'e-{p}-call', 'button', (296, 59, 78, 40), [call_rule], label=T('Call'), style={'background': 'color.success', 'color': '#ffffff', 'radius': '20'}),
    ]

def call_screen(id, name, who, avatar, text, buttons=(), rules=()):
    return screen(id, name, [el(f'e-{id[2:]}-call', 'system', (0, 110, 390, 360), role='call', texts={'title': T(who), 'text': text}, iconMediaId=avatar), *buttons], rules)

def btn(id, frame, label, actions, colour):
    return el(id, 'button', frame, [r(f'r-{id[2:]}', tap, actions)], label=T(label), style={'background': colour, 'color': '#ffffff', 'radius': '45'})

ACCEPT, DECLINE = (240, 700, 90, 90), (60, 700, 90, 90)
END = (150, 700, 90, 90)

def phone_flow(p, me, other, my_avatar, other_avatar, lines, sent_var, outgoing):
    """Shared shape of both phones: chat, outgoing, incoming, in call, failed, no service, alert."""
    s = lambda k: f's-{p}-{k}'
    calls, answers, hangs = outgoing
    call_rule = r(f'r-{p}-call', tap, [iff(eq('v-network', True), [go(s('calling')), send(calls)], [go(s('noservice'))])])
    conv_rule = r(f'r-{p}-sent', {'type': 'textSent'}, lines['send'] + [{'type': 'incrementVariable', 'variableId': sent_var, 'by': 1}])
    chat = screen(s('chat'), 'Chat', header(p, other, other_avatar, call_rule) + [
        el(f'e-{p}-conv', 'conversation', (0, 111, 390, 699), [conv_rule], contact=other, readWhen='reply', items=lines['items'])])
    end_actions = [stop, play('m-ended'), go(s('chat')), send(hangs)]
    screens = [
        chat,
        call_screen(s('calling'), 'Calling', other, other_avatar, T('Calling…'), [btn(f'e-{p}-calling-end', END, 'End', end_actions, 'color.danger')]),
        call_screen(s('incoming'), 'Incoming call', other, other_avatar, T('Incoming call'), [
            btn(f'e-{p}-decline', DECLINE, 'Decline', [stop, go(s('chat')), send(hangs)], 'color.danger'),
            btn(f'e-{p}-accept', ACCEPT, 'Accept', [stop, go(s('oncall')), send(answers)], 'color.success')]),
        call_screen(s('oncall'), 'In call', other, other_avatar, [{'marker': 'screenTime'}], [btn(f'e-{p}-oncall-end', END, 'End', end_actions, 'color.danger')]),
        # Stays until touched: the alert may come over it, and leaving by itself would close the alert.
        call_screen(s('failed'), 'Call failed', other, other_avatar, T('Call failed'), rules=[r(f'r-{p}-failed-back', tap, [go(s('chat'))])]),
        call_screen(s('noservice'), 'No service', other, other_avatar, T('No service'), rules=[r(f'r-{p}-noservice-back', after(3_000_000), [go(s('chat'))])]),
        screen(s('alert'), 'Emergency alert', [
            el(f'e-{p}-alert', 'system', (20, 230, 350, 180), role='dialog', texts={'title': T('Emergency Alert'), 'text': T('Civil Alert Network: shelter in place now. Stay indoors, away from doors and windows. This is not a test.')}),
            el(f'e-{p}-alert-ok', 'button', (238, 357, 112, 36), [r(f'r-{p}-alert-ok', tap, [{'type': 'stopSound', 'mediaId': 'm-alert'}, {'type': 'closePopup'}])], label=T('OK'), style={'background': 'color.accent', 'color': '#ffffff', 'radius': '20'})], kind='overlay'),
    ]
    return screens

# Messages between the phones.
MESSAGES = [
    ('msg-leo-1', 'Leo: You up?', 'dev-leo', 'dev-maya'),
    ('msg-leo-2', 'Leo: Turn on the news', 'dev-leo', 'dev-maya'),
    ('msg-leo-3', 'Leo: Any channel', 'dev-leo', 'dev-maya'),
    ('msg-maya-1', 'Maya: Yeah, why?', 'dev-maya', 'dev-leo'),
    ('msg-maya-2', "Maya: What's going on?", 'dev-maya', 'dev-leo'),
    ('msg-leo-calls', 'Leo calls', 'dev-leo', 'dev-maya'),
    ('msg-leo-answers', 'Leo answers', 'dev-leo', 'dev-maya'),
    ('msg-leo-hangs-up', 'Leo hangs up', 'dev-leo', 'dev-maya'),
    ('msg-maya-calls', 'Maya calls', 'dev-maya', 'dev-leo'),
    ('msg-maya-answers', 'Maya answers', 'dev-maya', 'dev-leo'),
    ('msg-maya-hangs-up', 'Maya hangs up', 'dev-maya', 'dev-leo'),
]

def item(id, frm, text, arrival, typing=0):
    return {'id': id, 'from': frm, 'text': text, 'arrival': arrival, 'typingUs': typing}
SENT = {'after': 'textSent'}
MSG = lambda m: {'after': 'message', 'messageId': m}

leo_lines = {
    'items': [
        item('l1', 'actor', 'You up?', SENT),
        item('l2', 'contact', 'Yeah, why?', MSG('msg-maya-1'), 1_500_000),
        item('l3', 'actor', 'Turn on the news.', SENT),
        item('l4', 'actor', 'Any channel. Now.', SENT),
        item('l5', 'contact', "What's going on? You're scaring me", MSG('msg-maya-2'), 2_000_000),
    ],
    'send': [iff(eq('v-leo-sent', 0), [send('msg-leo-1')], [iff(eq('v-leo-sent', 1), [send('msg-leo-2')], [send('msg-leo-3')])])],
}
maya_lines = {
    'items': [
        item('m1', 'contact', 'You up?', MSG('msg-leo-1')),
        item('m2', 'actor', 'Yeah, why?', SENT),
        item('m3', 'contact', 'Turn on the news.', MSG('msg-leo-2'), 1_200_000),
        item('m4', 'contact', 'Any channel. Now.', MSG('msg-leo-3'), 1_000_000),
        item('m5', 'actor', "What's going on? You're scaring me", SENT),
    ],
    'send': [iff(eq('v-maya-sent', 0), [send('msg-maya-1')], [send('msg-maya-2')])],
}

def phone_rules(p, other_calls, other_answers, other_hangs, pings):
    s = lambda k: f's-{p}-{k}'
    rules = [r(f'r-{p}-ping-{i}', got(m), [play('m-ping')]) for i, m in enumerate(pings, 1)]
    rules += [
        r(f'r-{p}-rings', got(other_calls), [go(s('incoming')), play('m-ring', True)]),
        r(f'r-{p}-answered', got(other_answers), [go(s('oncall'))], on(s('calling'))),
        r(f'r-{p}-hung-up', got(other_hangs), [stop, play('m-ended'), go(s('chat'))], anyon(s('calling'), s('incoming'), s('oncall'))),
        r(f'r-{p}-cut', changed('v-network'), [setv('system:signal', 0),
            iff(anyon(s('calling'), s('incoming'), s('oncall')), [stop, play('m-ended'), go(s('failed'))], [])], eq('v-network', False), name='The network goes down'),
        r(f'r-{p}-alert', changed('v-alert'), [go(s('alert')), play('m-alert', True), {'type': 'vibrate', 'patternUs': [1_000_000, 300_000, 1_000_000, 300_000, 1_000_000]}], eq('v-alert', True), name='Emergency alert'),
    ]
    return rules

maya_screens = [screen('s-maya-lock', 'Lock screen', [el('e-maya-lock', 'system', (0, 0, 390, 844), role='lockScreen', texts={})],
                       [r('r-maya-unlock', {'type': 'swipe', 'direction': 'up'}, [go('s-maya-chat')])])]
maya_screens += phone_flow('maya', 'Maya', 'Leo', 'm-maya', 'm-leo', maya_lines, 'v-maya-sent', ('msg-maya-calls', 'msg-maya-answers', 'msg-maya-hangs-up'))
maya_rules = [r('r-maya-first', got('msg-leo-1'), [play('m-ping'), {'type': 'notify', 'app': 'Messages', 'title': T('Leo'), 'text': T('You up?'), 'iconMediaId': 'm-leo', 'onTap': [go('s-maya-chat')]}], on('s-maya-lock'), name='First message, on the lock screen')]
maya_rules += phone_rules('maya', 'msg-leo-calls', 'msg-leo-answers', 'msg-leo-hangs-up', ['msg-leo-2', 'msg-leo-3'])
leo_screens = phone_flow('leo', 'Leo', 'Maya', 'm-leo', 'm-maya', leo_lines, 'v-leo-sent', ('msg-leo-calls', 'msg-leo-answers', 'msg-leo-hangs-up'))
leo_rules = phone_rules('leo', 'msg-maya-calls', 'msg-maya-answers', 'msg-maya-hangs-up', ['msg-maya-1', 'msg-maya-2'])

tv_screens = [
    screen('s-tv-show', 'Night Waters', [el('e-tv-show', 'video', (0, 0, 1920, 1080), mediaId='m-show', loop=True, autoplay=True)]),
    screen('s-tv-bars', 'Colour bars', [el('e-tv-bars', 'image', (0, 0, 1920, 1080), mediaId='m-bars')],
           [r('r-tv-tone', shown, [play('m-tone', True)]), r('r-tv-broadcast', after(6_000_000), [stop, cut('s-tv-emergency')])]),
    screen('s-tv-emergency', 'Emergency broadcast', [el('e-tv-emergency', 'image', (0, 0, 1920, 1080), mediaId='m-emergency')],
           [r('r-tv-alert', shown, [play('m-alert')])]),
]
tv_rules = [r('r-tv-cut', changed('v-alert'), [cut('s-tv-bars')], eq('v-alert', True), name='The broadcast is cut')]

def phone(id, name, sys):
    return {'id': id, 'name': name, 'type': 'phone', 'touchscreen': True,
            'profile': {'width': 390, 'height': 844, 'orientation': 'portrait', 'safeArea': {'top': 47, 'right': 0, 'bottom': 34, 'left': 0}, 'letterbox': 'black', 'systemId': sys},
            'idleScreen': 'black',
            'simulation': {'hiddenGesture': {'corner': 'topRight', 'holdUs': 2_000_000, 'sizePx': 64, 'keys': []}, 'undefinedTap': 'flash', 'flashUs': 120_000,
                           'scripted': True, 'scriptedTyping': 'letter', 'emulatedKeyboard': True, 'autoStartDelayUs': 0}}

project = {
    'formatVersion': 5,
    'id': 'example-this-is-not-a-test',
    'name': 'This Is Not a Test',
    'systems': [
        {'id': 'sys-light', 'name': 'Móvil claro', 'path': 'systems/movil-claro'},
        {'id': 'sys-dark', 'name': 'Móvil oscuro', 'path': 'systems/movil-oscuro'},
        {'id': 'sys-desktop', 'name': 'Escritorio oscuro', 'path': 'systems/escritorio-oscuro'},
    ],
    'media': MEDIA,
    'devices': [
        phone('dev-maya', "Maya's phone", 'sys-light'),
        phone('dev-leo', "Leo's phone", 'sys-dark'),
        {'id': 'dev-tv', 'name': 'Living room TV', 'type': 'monitor', 'touchscreen': False,
         'profile': {'width': 1920, 'height': 1080, 'orientation': 'landscape', 'safeArea': {'top': 0, 'right': 0, 'bottom': 0, 'left': 0}, 'letterbox': 'black', 'systemId': 'sys-desktop'},
         'idleScreen': 'black',
         'simulation': {'hiddenGesture': {'corner': 'topLeft', 'holdUs': 2_000_000, 'sizePx': 64, 'keys': ['Control', 'Alt', 'Shift']}, 'undefinedTap': 'none', 'flashUs': 120_000,
                        'scripted': True, 'scriptedTyping': 'word', 'emulatedKeyboard': False, 'autoStartDelayUs': 0}},
    ],
    'scenes': [{
        'id': 'scene-1', 'name': 'Scene 1', 'locale': 'en-US',
        'fiction': {'mode': 'running', 'start': '2026-11-07T23:47:00', 'battery': 38, 'signal': 4, 'wifi': 0, 'carrier': 'Meridian'},
        'participants': [
            {'deviceId': 'dev-maya', 'startScreenId': 's-maya-lock', 'screens': maya_screens, 'rules': maya_rules},
            {'deviceId': 'dev-leo', 'system': {'battery': 21}, 'startScreenId': 's-leo-chat', 'screens': leo_screens, 'rules': leo_rules},
            {'deviceId': 'dev-tv', 'startScreenId': 's-tv-show', 'screens': tv_screens, 'rules': tv_rules},
        ],
        'variables': [
            {'id': 'v-network', 'name': 'network up', 'type': 'boolean', 'initial': True, 'showInOperator': True},
            {'id': 'v-alert', 'name': 'emergency alert', 'type': 'boolean', 'initial': False, 'showInOperator': True},
            {'id': 'v-leo-sent', 'name': 'Leo sent', 'type': 'number', 'initial': 0, 'showInOperator': False},
            {'id': 'v-maya-sent', 'name': 'Maya sent', 'type': 'number', 'initial': 0, 'showInOperator': False},
        ],
        'messages': [{'id': i, 'name': n, 'from': f, 'to': t} for i, n, f, t in MESSAGES],
        'commands': [],
        'takes': [
            {'id': 'take-1', 'name': 'Take 1', 'durationUs': 120_000_000,
             'notes': "The whole scene. Leo types first, on action. He calls once Maya asks what is going on. On the director's cue, switch “network up” off mid-sentence: the call drops on both phones. Switch “emergency alert” on when Maya turns to the TV. Maya tries to call back: no service.",
             'initial': {'variables': {}, 'startScreens': {}}, 'recordings': []},
            {'id': 'take-2', 'name': 'Alert insert', 'durationUs': 20_000_000,
             'notes': "Insert on Maya's phone, on the lock screen with the network already down. Switch “emergency alert” on after a beat.",
             'initial': {'variables': {'v-network': False, 'system:signal': 0}, 'startScreens': {'dev-maya': 's-maya-lock'}}, 'recordings': []},
            {'id': 'take-3', 'name': 'TV insert', 'durationUs': 20_000_000,
             'notes': 'Insert on the TV. Switch “emergency alert” on: the colour bars hold 6 s before the emergency broadcast.',
             'initial': {'variables': {}, 'startScreens': {'dev-tv': 's-tv-show'}}, 'recordings': []},
        ],
        'recordInputs': True,
        'slate': {'enabled': True, 'durationUs': 500_000, 'layout': 'full', 'size': 0.25, 'deviceIds': ['dev-maya', 'dev-leo', 'dev-tv']},
    }],
    'trash': [],
}
out = APP / 'src/example/this-is-not-a-test.json'
out.write_text(json.dumps(project, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
print(out, out.stat().st_size)
