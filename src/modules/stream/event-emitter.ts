/**
 * Event Emitter
 *
 * A lightweight EventEmitter implementation for browser compatibility.
 * Used by all stream classes in the browser environment.
 */

/**
 * Event listener function type
 */
export type EventListener = (...args: any[]) => void;

/**
 * Lightweight EventEmitter for browser compatibility
 */
export class EventEmitter {
  private _listeners: Map<string, EventListener[]> = new Map();

  /**
   * Add a listener for an event
   */
  on(event: string, listener: EventListener): this {
    let listeners = this._listeners.get(event);
    if (!listeners) {
      listeners = [];
      this._listeners.set(event, listeners);
    }
    listeners.push(listener);
    return this;
  }

  /**
   * Add a one-time listener for an event
   */
  once(event: string, listener: EventListener): this {
    const onceWrapper = (...args: any[]): void => {
      this.off(event, onceWrapper);
      listener(...args);
    };
    return this.on(event, onceWrapper);
  }

  /**
   * Remove a listener from an event
   */
  off(event: string, listener: EventListener): this {
    const listeners = this._listeners.get(event);
    if (listeners) {
      // Use lastIndexOf - recently added listeners are more likely to be removed
      const index = listeners.lastIndexOf(listener);
      if (index !== -1) {
        listeners.splice(index, 1);
      }
    }
    return this;
  }

  /**
   * Emit an event with arguments
   */
  emit(event: string, ...args: any[]): boolean {
    const listeners = this._listeners.get(event);
    if (listeners) {
      const len = listeners.length;
      if (len > 0) {
        // Copy array to allow listeners to remove themselves
        const copy = listeners.slice();
        for (let i = 0; i < len; i++) {
          copy[i].apply(this, args);
        }
        return true;
      }
    }
    return false;
  }

  /**
   * Remove all listeners for an event (or all events)
   */
  removeAllListeners(event?: string): this {
    if (event) {
      this._listeners.delete(event);
    } else {
      this._listeners.clear();
    }
    return this;
  }

  /**
   * Get all listeners for an event
   */
  listeners(event: string): EventListener[] {
    return this._listeners.get(event)?.slice() ?? [];
  }

  /**
   * Get the number of listeners for an event
   */
  listenerCount(event: string): number {
    return this._listeners.get(event)?.length ?? 0;
  }

  /**
   * Alias for on()
   */
  addListener(event: string, listener: EventListener): this {
    return this.on(event, listener);
  }

  /**
   * Alias for off()
   */
  removeListener(event: string, listener: EventListener): this {
    return this.off(event, listener);
  }

  /**
   * Prepend a listener to the beginning of the listeners array
   */
  prependListener(event: string, listener: EventListener): this {
    let listeners = this._listeners.get(event);
    if (!listeners) {
      listeners = [];
      this._listeners.set(event, listeners);
    }
    listeners.unshift(listener);
    return this;
  }

  /**
   * Prepend a one-time listener to the beginning of the listeners array
   */
  prependOnceListener(event: string, listener: EventListener): this {
    const onceWrapper = (...args: any[]): void => {
      this.off(event, onceWrapper);
      listener(...args);
    };
    return this.prependListener(event, onceWrapper);
  }

  /**
   * Get all event names that have listeners
   */
  eventNames(): string[] {
    return Array.from(this._listeners.keys());
  }
}
