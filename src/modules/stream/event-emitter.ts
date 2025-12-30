/**
 * Event Emitter
 *
 * Browser-compatible EventEmitter with a Node.js-like API surface.
 * Kept lightweight and allocation-lean for hot paths.
 */

export type EventListener = (...args: any[]) => void;

type ListenerList = EventListener[];

export class EventEmitter {
  private _listeners: Map<string | symbol, ListenerList> = new Map();
  private _maxListeners: number = EventEmitter.defaultMaxListeners;

  static defaultMaxListeners: number = 10;

  addListener(event: string | symbol, listener: EventListener): this {
    return this.on(event, listener);
  }

  on(event: string | symbol, listener: EventListener): this {
    let listeners = this._listeners.get(event);
    if (!listeners) {
      listeners = [];
      this._listeners.set(event, listeners);
    }

    // Warn if exceeding max listeners (skip check if maxListeners is 0 = unlimited)
    if (this._maxListeners > 0 && listeners.length >= this._maxListeners) {
      // Avoid hard dependency on console for bundle/minified builds
      console?.warn?.(
        `MaxListenersExceededWarning: Possible EventEmitter memory leak detected. ` +
          `${listeners.length + 1} ${String(event)} listeners added. ` +
          `Use emitter.setMaxListeners() to increase limit`
      );
    }

    listeners.push(listener);
    // Node emits 'newListener' only if someone is listening to it.
    if (event !== "newListener" && (this._listeners.get("newListener")?.length ?? 0) > 0) {
      this.emit("newListener", event, listener);
    }
    return this;
  }

  prependListener(event: string | symbol, listener: EventListener): this {
    let listeners = this._listeners.get(event);
    if (!listeners) {
      listeners = [];
      this._listeners.set(event, listeners);
    }
    listeners.unshift(listener);
    if (event !== "newListener" && (this._listeners.get("newListener")?.length ?? 0) > 0) {
      this.emit("newListener", event, listener);
    }
    return this;
  }

  once(event: string | symbol, listener: EventListener): this {
    const onceWrapper = (...args: any[]): void => {
      this.off(event, onceWrapper);
      listener.apply(this, args);
    };
    (onceWrapper as any).listener = listener;
    return this.on(event, onceWrapper);
  }

  prependOnceListener(event: string | symbol, listener: EventListener): this {
    const onceWrapper = (...args: any[]): void => {
      this.off(event, onceWrapper);
      listener.apply(this, args);
    };
    (onceWrapper as any).listener = listener;
    return this.prependListener(event, onceWrapper);
  }

  removeListener(event: string | symbol, listener: EventListener): this {
    return this.off(event, listener);
  }

  off(event: string | symbol, listener: EventListener): this {
    const listeners = this._listeners.get(event);
    if (!listeners || listeners.length === 0) {
      return this;
    }

    // Fast path: direct match
    const directIdx = listeners.indexOf(listener);
    if (directIdx !== -1) {
      listeners.splice(directIdx, 1);
      if (event !== "removeListener" && (this._listeners.get("removeListener")?.length ?? 0) > 0) {
        this.emit("removeListener", event, listener);
      }
      return this;
    }

    // Slow path: check for once wrapper
    for (let i = 0, len = listeners.length; i < len; i++) {
      if ((listeners[i] as any).listener === listener) {
        listeners.splice(i, 1);
        if (
          event !== "removeListener" &&
          (this._listeners.get("removeListener")?.length ?? 0) > 0
        ) {
          this.emit("removeListener", event, listener);
        }
        return this;
      }
    }

    return this;
  }

  emit(event: string | symbol, ...args: any[]): boolean {
    const listeners = this._listeners.get(event);
    if (!listeners || listeners.length === 0) {
      return false;
    }

    const len = listeners.length;
    if (len === 1) {
      try {
        listeners[0].apply(this, args);
      } catch (err) {
        if (event !== "error") {
          this.emit("error", err);
        }
      }
      return true;
    }

    if (len === 2) {
      const l0 = listeners[0];
      const l1 = listeners[1];
      try {
        l0.apply(this, args);
      } catch (err) {
        if (event !== "error") {
          this.emit("error", err);
        }
      }
      try {
        l1.apply(this, args);
      } catch (err) {
        if (event !== "error") {
          this.emit("error", err);
        }
      }
      return true;
    }

    // Snapshot to allow removal during emit
    const snapshot = listeners.slice();
    for (let i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i].apply(this, args);
      } catch (err) {
        if (event !== "error") {
          this.emit("error", err);
        }
      }
    }
    return true;
  }

  removeAllListeners(event?: string | symbol): this {
    if (event !== undefined) {
      this._listeners.delete(event);
    } else {
      this._listeners.clear();
    }
    return this;
  }

  listenerCount(event: string | symbol): number {
    return this._listeners.get(event)?.length ?? 0;
  }

  listeners(event: string | symbol): EventListener[] {
    const list = this._listeners.get(event);
    return list ? list.slice() : [];
  }

  rawListeners(event: string | symbol): EventListener[] {
    const list = this._listeners.get(event);
    return list ? list.slice() : [];
  }

  eventNames(): (string | symbol)[] {
    return [...this._listeners.keys()].filter(key => (this._listeners.get(key)?.length ?? 0) > 0);
  }

  setMaxListeners(n: number): this {
    this._maxListeners = n;
    return this;
  }

  getMaxListeners(): number {
    return this._maxListeners;
  }
}
