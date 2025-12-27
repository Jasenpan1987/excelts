/**
 * HyperlinkReader - Cross-Platform Streaming Hyperlink Reader
 *
 * This is the base implementation that works in both Node.js and Browser.
 * Uses the cross-platform EventEmitter from modules/stream.
 */

import { EventEmitter } from "../modules/stream/streams";
import { parseSax } from "../utils/parse-sax";
import { Enums } from "../doc/enums";
import { RelType } from "../xlsx/rel-type";
import type { WorkbookReader, InternalWorksheetOptions } from "./workbook-reader.base";

export interface HyperlinkReaderOptions {
  workbook: WorkbookReader;
  id: number;
  iterator: AsyncIterable<unknown>;
  options: InternalWorksheetOptions;
}

/** Hyperlink relationship parsed from worksheet rels */
export interface Hyperlink {
  type: number;
  rId: string;
  target: string;
  targetMode: string;
}

class HyperlinkReader extends EventEmitter {
  workbook: WorkbookReader;
  id: number;
  iterator: AsyncIterable<unknown>;
  options: InternalWorksheetOptions;
  hyperlinks?: Record<string, Hyperlink>;

  constructor({ workbook, id, iterator, options }: HyperlinkReaderOptions) {
    super();

    this.workbook = workbook;
    this.id = id;
    this.iterator = iterator;
    this.options = options;
  }

  get count(): number {
    return (this.hyperlinks && Object.keys(this.hyperlinks).length) || 0;
  }

  each(fn: (hyperlink: Hyperlink, rId: string) => void): void {
    if (this.hyperlinks) {
      Object.keys(this.hyperlinks).forEach(rId => {
        fn(this.hyperlinks![rId], rId);
      });
    }
  }

  async read(): Promise<void> {
    const { iterator, options } = this;
    let emitHyperlinks = false;
    let hyperlinks: Record<string, Hyperlink> | null = null;
    switch (options.hyperlinks) {
      case "emit":
        emitHyperlinks = true;
        break;
      case "cache":
        this.hyperlinks = hyperlinks = {};
        break;
      default:
        break;
    }

    if (!emitHyperlinks && !hyperlinks) {
      this.emit("finished");
      return;
    }

    try {
      for await (const events of parseSax(iterator)) {
        for (const { eventType, value } of events) {
          if (eventType === "opentag") {
            const node = value;
            if (node.name === "Relationship") {
              const rId = node.attributes.Id;
              switch (node.attributes.Type) {
                case RelType.Hyperlink:
                  {
                    const relationship: Hyperlink = {
                      type: Enums.RelationshipType.Hyperlink,
                      rId,
                      target: node.attributes.Target,
                      targetMode: node.attributes.TargetMode
                    };
                    if (emitHyperlinks) {
                      this.emit("hyperlink", relationship);
                    } else {
                      hyperlinks![relationship.rId] = relationship;
                    }
                  }
                  break;

                default:
                  break;
              }
            }
          }
        }
      }
      this.emit("finished");
    } catch (error) {
      this.emit("error", error);
    }
  }
}

export { HyperlinkReader };
