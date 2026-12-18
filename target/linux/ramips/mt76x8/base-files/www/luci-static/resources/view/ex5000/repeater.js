'use strict';
'require view';
'require fs';
'require ui';

/*
 * NETGEAR EX5000: Network > Repeater
 * Front end for /usr/sbin/ex5000-repeater: join an upstream Wi-Fi network and bridge it to
 * the LAN with relayd (like the stock repeater), set the 2.4/5 GHz access points, and an
 * isolated guest network.
 */

var HELPER = '/usr/sbin/ex5000-repeater';

function run(args) {
	return fs.exec(HELPER, args).then(function(res) {
		return { code: res.code, out: ((res.stdout || '') + (res.stderr || '')).trim() };
	}).catch(function(err) {
		return { code: -1, out: String(err) };
	});
}

/* password input + a Show/Hide button that toggles it between masked and plain text */
function pwField(input) {
	var btn = E('button', {
		'class': 'cbi-button',
		'title': _('Show or hide the password'),
		'click': function(ev) {
			ev.preventDefault();
			var show = (input.type === 'password');
			input.type = show ? 'text' : 'password';
			btn.textContent = show ? _('Hide') : _('Show');
		}
	}, [ _('Show') ]);
	return E('span', { 'style': 'white-space:nowrap' }, [ input, ' ', btn ]);
}

/* "name<TAB>value" lines from `ex5000-repeater config` */
function parseConfig(text) {
	var cfg = {};
	(text || '').split('\n').forEach(function(l) {
		var i = l.indexOf('\t');
		if (i > 0) cfg[l.substr(0, i)] = l.substr(i + 1);
	});
	return cfg;
}

/* set a text input if a value is stored */
function fill(input, v) {
	if (v != null && v !== '') input.value = v;
}

/* set a select only to a value it offers */
function fillSelect(sel, v) {
	if (v == null || v === '') return;
	var opts = sel.options || sel.children || [];
	for (var i = 0; i < opts.length; i++)
		if (opts[i].value === v) { sel.value = v; return; }
}

function parseScan(text) {
	return (text || '').split('\n').filter(function(l) { return l.indexOf('\t') > 0; }).map(function(l) {
		var f = l.split('\t');
		return { band: f[0], signal: f[1], enc: f[2], channel: f[3], ssid: f.slice(4).join('\t') };
	});
}

function encFor(enc) {
	enc = enc || '';
	if (/none|open/i.test(enc)) return 'none';
	if (/SAE/.test(enc) && /PSK/.test(enc)) return 'sae-mixed';
	if (/SAE/.test(enc)) return 'sae';
	if (/WPA2/.test(enc) && /WPA[^2]/.test(enc)) return 'psk-mixed';
	return 'psk2';
}

return view.extend({
	load: function() {
		return Promise.all([ run([ 'status' ]), run([ 'config' ]) ]);
	},

	render: function(data) {
		var status = data[0], cfg = parseConfig(data[1].out);
		var statusBox = E('pre', { 'style': 'white-space:pre-wrap' }, [ status.out ]);

		var ssid = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': _('Upstream network name (SSID)') });
		var key = E('input', { 'class': 'cbi-input-password', 'type': 'password', 'placeholder': _('Upstream password (8 or more characters)') });
		var band = E('select', { 'class': 'cbi-input-select' }, [
			E('option', { 'value': 'auto' }, _('Auto (scan, prefer 5 GHz)')),
			E('option', { 'value': '5g' }, _('5 GHz')),
			E('option', { 'value': '2g' }, _('2.4 GHz'))
		]);
		var enc = E('select', { 'class': 'cbi-input-select' }, [
			E('option', { 'value': 'psk2' }, _('WPA2-PSK')),
			E('option', { 'value': 'sae-mixed' }, _('WPA2/WPA3 mixed')),
			E('option', { 'value': 'sae' }, _('WPA3-SAE')),
			E('option', { 'value': 'psk-mixed' }, _('WPA/WPA2 mixed')),
			E('option', { 'value': 'none' }, _('Open (no password)'))
		]);
		var found = E('select', { 'class': 'cbi-input-select', 'style': 'min-width:20em' }, [
			E('option', { 'value': '' }, _('(scan to list networks)'))
		]);
		var nets = [];

		function bandSel(both) {
			return E('select', { 'class': 'cbi-input-select' }, [
				E('option', { 'value': 'both' }, both),
				E('option', { 'value': '5g' }, _('5 GHz only')),
				E('option', { 'value': '2g' }, _('2.4 GHz only'))
			]);
		}
		function encSel() {
			return E('select', { 'class': 'cbi-input-select' }, [
				E('option', { 'value': 'psk2' }, _('WPA2-PSK')),
				E('option', { 'value': 'sae-mixed' }, _('WPA2/WPA3 mixed')),
				E('option', { 'value': 'sae' }, _('WPA3-SAE')),
				E('option', { 'value': 'none' }, _('Open (no password)'))
			]);
		}
		var apSsid = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': _('Network name served by the EX5000') });
		var apKey = E('input', { 'class': 'cbi-input-password', 'type': 'password', 'placeholder': _('Password (8 or more characters)') });
		var apBand = bandSel(_('Both bands (same name)'));
		var apEnc = encSel();
		var gSsid = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': _('Guest network name') });
		var gKey = E('input', { 'class': 'cbi-input-password', 'type': 'password', 'placeholder': _('Guest password (8 or more characters)') });
		var gBand = bandSel(_('Both bands'));
		var gEnc = encSel();
		var gBlock = E('select', { 'class': 'cbi-input-select' }, [
			E('option', { 'value': 'private' }, _('All private networks (10.x, 172.16-31.x, 192.168.x)')),
			E('option', { 'value': 'upstream' }, cfg.up_subnet ? _('Only the upstream network (%s)').format(cfg.up_subnet) : _('Only the upstream network'))
		]);

		/* prefill from the current settings (stored values even if that part is currently off) */
		fill(ssid, cfg.up_ssid); fill(key, cfg.up_key); fillSelect(band, cfg.up_band); fillSelect(enc, cfg.up_enc);
		fill(apSsid, cfg.ap_ssid); fill(apKey, cfg.ap_key); fillSelect(apBand, cfg.ap_band); fillSelect(apEnc, cfg.ap_enc);
		fill(gSsid, cfg.guest_ssid); fill(gKey, cfg.guest_key); fillSelect(gBand, cfg.guest_band); fillSelect(gEnc, cfg.guest_enc);
		fillSelect(gBlock, cfg.guest_block);

		found.addEventListener('change', function() {
			var n = nets[+found.value];
			if (!n) return;
			ssid.value = n.ssid;
			band.value = n.band;
			enc.value = encFor(n.enc);
			key.focus();
		});

		function refresh() {
			return run([ 'status' ]).then(function(r) { statusBox.textContent = r.out; });
		}

		function scan(ev) {
			// Asynchronous: scanning takes the radios off-channel, so the browser's own Wi-Fi link
			// may blip (it roams between the 2.4/5 GHz APs). Start in the background, then poll and
			// tolerate failed polls until the result is ready.
			var btn = ev.currentTarget, deadline = Date.now() + 60000;
			btn.disabled = true;
			found.innerHTML = '';
			found.appendChild(E('option', { 'value': '' }, _('Scanning… (Wi-Fi may blip for a few seconds)')));

			function show(text) {
				nets = parseScan(text);
				found.innerHTML = '';
				found.appendChild(E('option', { 'value': '' }, nets.length ? _('Select a network…') : _('No networks found')));
				nets.forEach(function(n, i) {
					found.appendChild(E('option', { 'value': i },
						'%s  (%s ch %s, %s dBm, %s)'.format(n.ssid, n.band === '5g' ? '5 GHz' : '2.4 GHz', n.channel, n.signal, n.enc)));
				});
			}

			function poll() {
				return new Promise(function(resolve) { setTimeout(resolve, 2000); }).then(function() {
					return run([ 'scan-result' ]);
				}).then(function(r) {
					if (r.code === 0 && r.out !== 'RUNNING' && r.out !== 'NONE')
						return show(r.out);
					if (Date.now() > deadline) {
						found.innerHTML = '';
						found.appendChild(E('option', { 'value': '' }, _('Scan timed out; try again')));
						return;
					}
					return poll();   // still running, or the request failed while Wi-Fi blipped
				});
			}

			return run([ 'scan-start' ]).then(poll).finally(function() { btn.disabled = false; });
		}

		function apply(args, title, note) {
			ui.showModal(title, [
				E('p', { 'class': 'spinning' }, _('Applying… Wi-Fi restarts, so this page may lose its connection for a moment.')),
				note ? E('p', note) : ''
			]);
			return run(args).then(function(r) {
				ui.hideModal();
				if (r.code === -1) {
					ui.addNotification(null, E('p', _('Connection lost while applying. Reconnect to the EX5000 network and reload this page; in repeater mode the EX5000 is reachable at its "wwan" address (see Status, or your main router\'s DHCP list).')), 'warning');
					return;
				}
				ui.addNotification(null, E('pre', { 'style': 'white-space:pre-wrap' }, r.out), r.code === 0 ? 'info' : 'danger');
				return refresh();
			});
		}

		function join() {
			if (!ssid.value) { ui.addNotification(null, E('p', _('Enter or select the upstream network name.')), 'warning'); return; }
			if (enc.value !== 'none' && key.value.length < 8) { ui.addNotification(null, E('p', _('The password must be at least 8 characters.')), 'warning'); return; }
			return apply([ ssid.value, key.value, band.value, enc.value ], _('Joining "%s"').format(ssid.value),
				_('Clients then get addresses from the upstream router and 192.168.1.1 stops answering; reach the EX5000 at its wwan address afterwards.'));
		}

		function setAp() {
			if (!apSsid.value) { ui.addNotification(null, E('p', _('Enter the access point name.')), 'warning'); return; }
			if (apEnc.value !== 'none' && apKey.value.length < 8) { ui.addNotification(null, E('p', _('The password must be at least 8 characters.')), 'warning'); return; }
			return apply([ 'ap', apSsid.value, apKey.value, apBand.value, apEnc.value ], _('Updating access point'),
				_('If you are connected through this access point, reconnect using the new name/password.'));
		}

		function setGuest() {
			if (!gSsid.value) { ui.addNotification(null, E('p', _('Enter the guest network name.')), 'warning'); return; }
			if (gEnc.value !== 'none' && gKey.value.length < 8) { ui.addNotification(null, E('p', _('The password must be at least 8 characters.')), 'warning'); return; }
			return apply([ 'guest', gSsid.value, gKey.value, gBand.value, gEnc.value ], _('Enabling guest network'), '');
		}

		function setBlock() {
			return run([ 'guest-block', gBlock.value ]).then(function(r) {
				ui.addNotification(null, E('pre', { 'style': 'white-space:pre-wrap' }, r.out), r.code === 0 ? 'info' : 'danger');
				return refresh();
			});
		}

		function guestOff() {
			return apply([ 'guest', 'off' ], _('Disabling guest network'), '');
		}

		function stop() {
			return apply([ 'off' ], _('Back to setup mode'), _('The EX5000 serves its own network again at 192.168.1.1.'));
		}

		return E([], [
			E('h2', _('Repeater')),
			E('div', { 'class': 'cbi-map-descr' }, _('Join an upstream Wi-Fi network and repeat it on both bands, like the stock firmware. The uplink uses the radio matching the upstream band (that radio\'s access point follows the upstream channel). Clients get their addresses from the upstream router (relayd bridge).')),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Status')),
				statusBox,
				E('button', { 'class': 'cbi-button', 'click': ui.createHandlerFn(this, refresh) }, _('Refresh'))
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Upstream network')),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Nearby networks')),
					E('div', { 'class': 'cbi-value-field' }, [
						found, ' ',
						E('button', { 'class': 'cbi-button cbi-button-action', 'click': ui.createHandlerFn(this, scan) }, _('Scan'))
					])
				]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Network name (SSID)')), E('div', { 'class': 'cbi-value-field' }, ssid) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Password')), E('div', { 'class': 'cbi-value-field' }, pwField(key)) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Band')), E('div', { 'class': 'cbi-value-field' }, band) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Security')), E('div', { 'class': 'cbi-value-field' }, enc) ]),
				E('div', { 'class': 'cbi-page-actions' }, [
					E('button', { 'class': 'cbi-button cbi-button-negative', 'click': ui.createHandlerFn(this, stop) }, _('Stop repeating')), ' ',
					E('button', { 'class': 'cbi-button cbi-button-apply', 'click': ui.createHandlerFn(this, join) }, _('Join and repeat'))
				])
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Access points (2.4 GHz and 5 GHz)')),
				E('div', { 'class': 'cbi-section-descr' }, _('The network the EX5000 serves to your devices. Both bands stay on while repeating, whichever band the upstream uses.')),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Network name (SSID)')), E('div', { 'class': 'cbi-value-field' }, [
					apSsid, ' ',
					E('button', { 'class': 'cbi-button', 'click': function() { if (ssid.value) apSsid.value = ssid.value + '_EXT'; } }, _('Use upstream name + _EXT'))
				]) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Password')), E('div', { 'class': 'cbi-value-field' }, pwField(apKey)) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Bands')), E('div', { 'class': 'cbi-value-field' }, apBand) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Security')), E('div', { 'class': 'cbi-value-field' }, apEnc) ]),
				E('div', { 'class': 'cbi-page-actions' }, [
					E('button', { 'class': 'cbi-button cbi-button-apply', 'click': ui.createHandlerFn(this, setAp) }, _('Apply access point settings'))
				])
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Guest network')),
				E('div', { 'class': 'cbi-section-descr' }, _('Separate, isolated network (192.168.3.0/24) with internet access: guests cannot reach each other or this page, and are blocked from the networks chosen below. Needs an active upstream for internet.')),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Network name (SSID)')), E('div', { 'class': 'cbi-value-field' }, gSsid) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Password')), E('div', { 'class': 'cbi-value-field' }, pwField(gKey)) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Bands')), E('div', { 'class': 'cbi-value-field' }, gBand) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Security')), E('div', { 'class': 'cbi-value-field' }, gEnc) ]),
				E('div', { 'class': 'cbi-value' }, [ E('label', { 'class': 'cbi-value-title' }, _('Block guests from')), E('div', { 'class': 'cbi-value-field' }, [
					gBlock, ' ',
					E('button', { 'class': 'cbi-button cbi-button-save', 'click': ui.createHandlerFn(this, setBlock) }, _('Save'))
				]) ]),
				E('div', { 'class': 'cbi-page-actions' }, [
					E('button', { 'class': 'cbi-button cbi-button-negative', 'click': ui.createHandlerFn(this, guestOff) }, _('Disable guest network')), ' ',
					E('button', { 'class': 'cbi-button cbi-button-apply', 'click': ui.createHandlerFn(this, setGuest) }, _('Enable / update guest network'))
				])
			])
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
