function Read-PilotWorkerStatus([string[]] $OutputLines) {
    $prefix = 'VINHGPT_WORKER_STATUS '
    $records = @($OutputLines | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) })
    if ($records.Count -ne 1) { throw 'Expected one machine-readable worker status record.' }
    $status = ConvertFrom-Json -InputObject $records[0].Substring($prefix.Length) -AsHashtable -ErrorAction Stop
    foreach ($kind in 'active', 'reserved', 'scheduled') {
        $count = $status[$kind]
        if (($count -isnot [int] -and $count -isnot [long]) -or $count -lt 0) {
            throw "Missing or invalid $kind task count from worker."
        }
    }
    $status
}

function Get-PilotWorkerStatus([string] $Worker) {
    $probe = @'
import json
import socket

from docsgpt.celery_init import celery

worker = f"celery@{socket.gethostname()}"
inspector = celery.control.inspect(destination=[worker], timeout=4)
counts = {}
for kind in ("active", "reserved", "scheduled"):
    reply = getattr(inspector, kind)() or {}
    tasks = reply.get(worker)
    if not isinstance(tasks, list):
        raise SystemExit(f"Worker inspection did not return a task list for {kind}.")
    counts[kind] = len(tasks)
print("VINHGPT_WORKER_STATUS " + json.dumps(counts), flush=True)
'@
    $output = @($probe | docker exec -i $Worker timeout 18s python - 2>$null)
    if ($LASTEXITCODE -ne 0) { throw 'Could not verify Celery worker status.' }
    Read-PilotWorkerStatus $output
}

function Stop-PilotForMaintenance([string] $Api, [string] $Worker) {
    # Verify worker control before pausing API traffic. Recheck after the API
    # has stopped accepting requests so tasks already submitted can finish.
    $null = Get-PilotWorkerStatus $Worker
    try {
        docker stop --time 60 $Api | Out-Null
        $deadline = [DateTime]::UtcNow.AddSeconds(90)
        do {
            $status = Get-PilotWorkerStatus $Worker
            if ($status.active + $status.reserved + $status.scheduled -eq 0) { break }
            Start-Sleep -Seconds 3
        } while ([DateTime]::UtcNow -lt $deadline)
        if ($status.active + $status.reserved + $status.scheduled -ne 0) {
            throw 'Worker still has running, reserved or scheduled tasks. Deployment paused.'
        }

        docker stop --time 90 $Worker | Out-Null
        $exitStatus = docker inspect --format '{{.State.ExitCode}} {{.State.OOMKilled}}' $Worker
        if ($exitStatus -ne '0 false') { throw 'Worker did not exit cleanly. Maintenance aborted.' }
        Write-Output 'Worker drained and exited cleanly before maintenance.'
    } catch {
        docker start $Worker $Api | Out-Null
        throw
    }
}
