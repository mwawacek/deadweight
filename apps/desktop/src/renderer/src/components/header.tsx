import type { Ref } from "react";
import { useLocale } from "../i18n/locale.tsx";
import type { DiskUsage } from "../use-cleaner.ts";
import { Button } from "./button.tsx";

const NEARLY_FULL = 0.9;

export function Header({
  disk,
  demo,
  scan,
  scanButton,
  onScan,
}: {
  disk: DiskUsage;
  demo: boolean;
  scan: {
    running: boolean;
    first: boolean;
    disabled: boolean;
    finished: number;
    total: number;
  };
  scanButton: Ref<HTMLButtonElement>;
  onScan(): void;
}) {
  const { header } = useLocale().texts;
  const label = scan.first ? header.firstScan : header.scanAgain;
  return (
    <header>
      {demo && <p className="demo">{header.demo}</p>}
      <h1>Deadweight</h1>
      <DiskGauge disk={disk} />
      <Button
        ref={scanButton}
        look={scan.first ? "primary" : "plain"}
        disabled={scan.disabled}
        onClick={onScan}
      >
        {scan.running ? header.scanning : label}
      </Button>
      {scan.running && (
        <progress
          value={scan.finished}
          max={scan.total}
          aria-label={header.progress(scan.finished, scan.total)}
        />
      )}
    </header>
  );
}

function DiskGauge({ disk }: { disk: DiskUsage }) {
  const { texts, bytes } = useLocale();
  const used =
    disk.status === "known" ? 1 - disk.freeBytes / disk.totalBytes : 0;
  return (
    <div className="disk">
      <p>
        <span>{texts.header.disk}</span>
        {disk.status === "known" && (
          <span>
            <strong className="number">{bytes(disk.freeBytes)}</strong>{" "}
            {texts.header.freeOf}{" "}
            <span className="number">{bytes(disk.totalBytes)}</span>
          </span>
        )}
        {disk.status === "failed" && <span>{texts.header.diskFailed}</span>}
      </p>
      <div className="gauge" aria-hidden="true">
        <div
          className={used > NEARLY_FULL ? "nearly-full" : ""}
          style={{ width: `${used * 100}%` }}
        />
      </div>
    </div>
  );
}
