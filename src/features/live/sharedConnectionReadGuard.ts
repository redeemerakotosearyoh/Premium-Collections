export type SharedConnectionRead = {
  sequence: number;
  revision: number;
};

export class SharedConnectionReadGuard {
  private latestSequence = 0;
  private revision = 0;

  beginRead(): SharedConnectionRead {
    this.latestSequence += 1;
    return {
      sequence: this.latestSequence,
      revision: this.revision,
    };
  }

  isCurrentRead(read: SharedConnectionRead): boolean {
    return (
      read.sequence === this.latestSequence &&
      read.revision === this.revision
    );
  }

  isLatestRead(read: SharedConnectionRead): boolean {
    return read.sequence === this.latestSequence;
  }

  noteConnectionUpdate(): void {
    this.revision += 1;
  }
}
