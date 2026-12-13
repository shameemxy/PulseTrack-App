/**
 * Single-owner arbiter for the microphone. The passive audio level meter (TelemetryStrip) and the SOS
 * voice recorder (MediaStateMachine) both need an Android AudioRecord / iOS input; opening a second one while
 * the first is still releasing makes the SOS clip fail with "Could not start voice recording".
 *
 *  - 'sos' preempts 'meter': the meter's onPreempt() stops its recorder, and we await its release (bounded)
 *  - 'meter' simply waits until the microphone is free again
 */

export type MicOwner = 'meter' | 'sos';

export interface MicLease {
  readonly owner: MicOwner;
  release: () => void;
}

interface Holder {
  owner: MicOwner;
  preempt?: () => Promise<void> | void;
  released: Promise<void>;
  resolveReleased: () => void;
}

const PREEMPT_TIMEOUT_MS = 1500;

function timeout(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class MicArbiter {
  private holder: Holder | null = null;

  async acquire(owner: MicOwner, onPreempt?: () => Promise<void> | void): Promise<MicLease> {
    if (owner === 'sos' && this.holder && this.holder.owner !== 'sos') {
      const current = this.holder;
      try {
        await Promise.race([Promise.resolve(current.preempt?.()), timeout(PREEMPT_TIMEOUT_MS)]);
      } catch {
        /* a failing preempt must never block an SOS recording */
      }
      await Promise.race([current.released, timeout(PREEMPT_TIMEOUT_MS)]);
      if (this.holder === current) {
        // The meter never released in time: take over rather than losing the SOS clip.
        this.holder = null;
        current.resolveReleased();
      }
    }

    while (this.holder) {
      await this.holder.released;
    }

    let resolveReleased: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      resolveReleased = resolve;
    });
    const holder: Holder = { owner, preempt: onPreempt, released, resolveReleased };
    this.holder = holder;

    return {
      owner,
      release: () => {
        if (this.holder === holder) this.holder = null;
        holder.resolveReleased();
      },
    };
  }

  currentOwner(): MicOwner | null {
    return this.holder?.owner ?? null;
  }
}

export const micArbiter = new MicArbiter();
