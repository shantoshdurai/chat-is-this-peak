import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';

export interface HotkeySpec {
  id: string;
  combo: string;
}

const VK_MAP: Record<string, number> = {
  Numpad0: 0x60,
  Numpad1: 0x61,
  Numpad2: 0x62,
  Numpad3: 0x63,
  Numpad4: 0x64,
  Numpad5: 0x65,
  Numpad6: 0x66,
  Numpad7: 0x67,
  Numpad8: 0x68,
  Numpad9: 0x69,
  NumpadMultiply: 0x6a,
  NumpadAdd: 0x6b,
  NumpadSubtract: 0x6d,
  NumpadDecimal: 0x6e,
  NumpadDivide: 0x6f,
  Digit0: 0x30,
  Digit1: 0x31,
  Digit2: 0x32,
  Digit3: 0x33,
  Digit4: 0x34,
  Digit5: 0x35,
  Digit6: 0x36,
  Digit7: 0x37,
  Digit8: 0x38,
  Digit9: 0x39,
  Equal: 0xbb,
  Minus: 0xbd,
  BracketLeft: 0xdb,
  BracketRight: 0xdd
};

for (let c = 65; c <= 90; c++) {
  VK_MAP[`Key${String.fromCharCode(c)}`] = c;
}
for (let f = 1; f <= 24; f++) {
  VK_MAP[`F${f}`] = 0x70 + (f - 1);
}

export const DEFAULT_HOTKEY_BINDINGS: Record<string, string> = {
  stream_start: 'Numpad1',
  hype: 'Numpad2',
  fail: 'Numpad3',
  funny: 'Numpad4',
  chaos: 'Numpad5',
  debate: 'Numpad6',
  gaslight: 'Numpad7',
  pause_reading: 'Numpad8',
  qa_burst: 'Numpad9',
  unpin: 'Ctrl+Shift+KeyU'
};

interface CompiledBinding {
  id: string;
  vk: number;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

function compileCombo(id: string, combo: string): CompiledBinding | null {
  const parts = combo.split('+').map((p) => p.trim());
  const key = parts[parts.length - 1];
  const vk = VK_MAP[key];
  if (!vk) return null;
  return {
    id,
    vk,
    ctrl: parts.includes('Control'),
    alt: parts.includes('Alt'),
    shift: parts.includes('Shift')
  };
}

export class GlobalHotkeyBridge extends EventEmitter {
  private child: ChildProcess | null = null;
  private enabled = false;
  private bindings: Record<string, string> = { ...DEFAULT_HOTKEY_BINDINGS };
  private lineBuffer = '';

  constructor() {
    super();
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) this.restart();
    else this.stop();
  }

  setBindings(bindings: Record<string, string>): void {
    this.bindings = { ...DEFAULT_HOTKEY_BINDINGS, ...bindings };
    if (this.enabled) this.restart();
  }

  getBindings(): Record<string, string> {
    return { ...this.bindings };
  }

  private buildCompiledList(): CompiledBinding[] {
    const out: CompiledBinding[] = [];
    for (const [id, combo] of Object.entries(this.bindings)) {
      const c = compileCombo(id, combo);
      if (c) out.push(c);
    }
    // Always add stealth Stage 0..10 hotkeys: Ctrl+Shift+0..9 and Ctrl+Shift+= (Stage 10)
    for (let s = 0; s <= 9; s++) {
      out.push({ id: `stage_${s}`, vk: 0x30 + s, ctrl: true, alt: false, shift: true });
    }
    out.push({ id: 'stage_10', vk: 0xbb, ctrl: true, alt: false, shift: true });
    return out;
  }

  restart(): void {
    this.stop();
    if (!this.enabled || process.platform !== 'win32') return;

    const specs = this.buildCompiledList();
    if (specs.length === 0) return;

    // Serialize specs compactly as id|vk|ctrl|alt|shift lines inside PowerShell
    const serialized = specs
      .map((s) => `${s.id}|${s.vk}|${s.ctrl ? 1 : 0}|${s.alt ? 1 : 0}|${s.shift ? 1 : 0}`)
      .join(';');

    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class PeakKeys {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
"@
$items = "${serialized}" -split ';' | ForEach-Object {
  $p = $_ -split '\\|'
  [PSCustomObject]@{ Id=$p[0]; Vk=[int]$p[1]; Ctrl=($p[2] -eq '1'); Alt=($p[3] -eq '1'); Shift=($p[4] -eq '1'); Prev=$false }
}
$parentPid = ${process.pid}
while ($true) {
  Start-Sleep -Milliseconds 42
  if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }
  $cDown = (([PeakKeys]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0)
  $aDown = (([PeakKeys]::GetAsyncKeyState(0x12) -band 0x8000) -ne 0)
  $sDown = (([PeakKeys]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0)
  foreach ($it in $items) {
    $kDown = (([PeakKeys]::GetAsyncKeyState($it.Vk) -band 0x8000) -ne 0)
    $match = $kDown -and ($cDown -eq $it.Ctrl) -and ($aDown -eq $it.Alt) -and ($sDown -eq $it.Shift)
    if ($match -and -not $it.Prev) {
      [Console]::Out.WriteLine("HIT:" + $it.Id)
      [Console]::Out.Flush()
    }
    $it.Prev = $match
  }
}
`;

    try {
      const encoded = Buffer.from(ps, 'utf16le').toString('base64');
      const child = spawn(
        'powershell',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
      );
      this.child = child;
      this.lineBuffer = '';

      child.stdout?.on('data', (chunk: Buffer) => {
        this.lineBuffer += chunk.toString('utf8');
        let idx: number;
        while ((idx = this.lineBuffer.indexOf('\n')) !== -1) {
          const line = this.lineBuffer.slice(0, idx).trim();
          this.lineBuffer = this.lineBuffer.slice(idx + 1);
          if (line.startsWith('HIT:')) {
            const action = line.slice(4).trim();
            if (action) this.emit('hotkey', action);
          }
        }
      });

      child.on('exit', () => {
        if (this.child === child) this.child = null;
      });
    } catch {
      // Non-fatal fallback: in-panel hotkeys still work
    }
  }

  stop(): void {
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // ignore
      }
      this.child = null;
    }
  }
}
