# Run locally against Workflow 03 before moving the live Meta callback.
# The App Secret is prompted as a SecureString, never written to a file or sent.
[CmdletBinding()]
param(
    [string]$RouterUrl,
    [string]$PhoneNumberId,
    [switch]$SelfTest
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Get-ProductionRouterUrl {
    param([string]$Value)
    $parsed = $null
    if (-not [Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$parsed) -or
        $parsed.Scheme -ne 'https' -or $parsed.UserInfo -or $parsed.Query -or $parsed.Fragment -or
        $parsed.AbsolutePath -notmatch '/webhook/srv-shared-whatsapp-inbound/?$') {
        throw 'Use Workflow 03 Meta incoming messages Production URL, without query parameters. Do not use the CSAT URL or a webhook-test URL.'
    }
    return $parsed.AbsoluteUri.TrimEnd('/')
}

function Get-BodySignature {
    param([Security.SecureString]$Secret, [byte[]]$Bytes)
    $pointer = [IntPtr]::Zero
    $keyBytes = $null
    $signer = $null
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secret)
        $keyBytes = [Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer))
        $signer = New-Object Security.Cryptography.HMACSHA256
        $signer.Key = $keyBytes
        return 'sha256=' + ([BitConverter]::ToString($signer.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant()
    }
    finally {
        if ($null -ne $signer) { $signer.Dispose() }
        if ($null -ne $keyBytes) { [Array]::Clear($keyBytes, 0, $keyBytes.Length) }
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    }
}

function New-RouterProbe {
    param([ValidateSet('receipt','csat','visitor')][string]$Kind, [string]$SharedPhoneId)
    $probeId = 'wamid.srv_router_probe.' + [Guid]::NewGuid().ToString('N')
    $value = [ordered]@{ messaging_product='whatsapp'; metadata=@{ phone_number_id=$SharedPhoneId } }
    if ($Kind -eq 'receipt') {
        $value.statuses = @(@{ id=$probeId; status='delivered'; timestamp='1793200000' })
    }
    else {
        # An all-zero synthetic sender is never a real visitor or CSAT respondent.
        $message = [ordered]@{ from='000000000000'; id=$probeId; timestamp='1793200000'; type='unsupported' }
        if ($Kind -eq 'visitor') {
            $message.type = 'button'
            # Empty visible text also prevents the supplied CSAT router from entering
            # its engine if a destination URL was configured incorrectly.
            $message.button = @{
                text=''
                payload='rms|approve|00000000-0000-4000-8000-000000000000|invalid-router-probe'
            }
        }
        $value.messages = @($message)
    }
    $body = [ordered]@{
        object='whatsapp_business_account'
        entry=@(@{ id='srv-router-probe'; changes=@(@{ field='messages'; value=$value }) })
    }
    return ConvertTo-Json -InputObject $body -Depth 16 -Compress
}

function Assert-RouterProbe {
    param(
        [string]$Name, [string]$Destination, [string]$Body,
        [Security.SecureString]$Secret, [int]$ExpectedStatus,
        [int]$ExpectedProcessed=-1, [switch]$WrongSignature
    )
    $bytes = [Text.Encoding]::UTF8.GetBytes($Body)
    $signature = Get-BodySignature -Secret $Secret -Bytes $bytes
    if ($WrongSignature) {
        $replacement = '0'
        if ($signature[7] -eq '0') { $replacement = '1' }
        $signature = 'sha256=' + $replacement + $signature.Substring(8)
    }
    $status = 0
    $responseBody = ''
    try {
        $result = Invoke-WebRequest -Uri $Destination -Method Post -Body $bytes `
            -ContentType 'application/json; charset=utf-8' -Headers @{ 'x-hub-signature-256'=$signature } `
            -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 45 -ErrorAction Stop
        $status = [int]$result.StatusCode
        $responseBody = [string]$result.Content
    }
    catch {
        $failedResponse = $_.Exception.Response
        if ($null -eq $failedResponse) {
            throw "$Name could not reach the router. Keep Meta's callback unchanged; check the URL, publication and n8n execution."
        }
        $status = [int]$failedResponse.StatusCode
    }
    if ($status -ne $ExpectedStatus) {
        throw "$Name failed: expected HTTP $ExpectedStatus, received HTTP $status. Stop here and inspect Workflow 03's execution. Do not change Meta's callback."
    }
    if ($ExpectedProcessed -ge 0) {
        try { $data = ConvertFrom-Json -InputObject $responseBody } catch {
            throw "$Name returned an unexpected response. Check that this is Workflow 03's URL."
        }
        if ($data.ok -ne $true -or $data.processed -ne $ExpectedProcessed) {
            throw "$Name did not process the expected number of messages. Check Routing configuration, Phone Number ID and destination executions. Keep Meta's callback unchanged."
        }
    }
    Write-Host "PASS: $Name (HTTP $status)" -ForegroundColor Green
}

if ($SelfTest) {
    # RFC 4231, HMAC-SHA-256 test case 2. No network calls or private credentials.
    $fakeSecret = ConvertTo-SecureString -String 'Jefe' -AsPlainText -Force
    try {
        $actual = Get-BodySignature -Secret $fakeSecret -Bytes ([Text.Encoding]::UTF8.GetBytes('what do ya want for nothing?'))
        if ($actual -ne 'sha256=5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843') { throw 'HMAC test vector failed.' }
        foreach ($kind in @('receipt','csat','visitor')) {
            $probe = New-RouterProbe -Kind $kind -SharedPhoneId '123456789' | ConvertFrom-Json
            $value = $probe.entry[0].changes[0].value
            if ($value.metadata.phone_number_id -ne '123456789') { throw 'Phone ID was not preserved.' }
            if ($kind -eq 'receipt') {
                if ($value.PSObject.Properties['messages']) { throw 'A receipt must not contain a message.' }
            }
            else {
                $message = $value.messages[0]
                if ($message.from -ne '000000000000' -or $message.PSObject.Properties['text'] -or $message.PSObject.Properties['interactive']) { throw 'Probe must not contain feedback text or a real sender.' }
                if ($kind -eq 'visitor' -and ($message.button.text -ne '' -or $message.button.payload -notmatch '^rms\|approve\|.+\|invalid-router-probe$')) { throw 'Visitor probe must contain an invalid action signature and no visible text.' }
                if ($kind -eq 'csat' -and $message.type -ne 'unsupported') { throw 'CSAT probe must take the ignored branch.' }
            }
        }
        [void](Get-ProductionRouterUrl 'https://automation.example/webhook/srv-shared-whatsapp-inbound')
        foreach ($bad in @('http://automation.example/webhook/srv-shared-whatsapp-inbound','https://automation.example/webhook/csat-whatsapp-inbound','https://automation.example/webhook-test/srv-shared-whatsapp-inbound','https://automation.example/webhook/srv-shared-whatsapp-inbound?secret=value')) {
            $blocked = $false
            try { [void](Get-ProductionRouterUrl $bad) } catch { $blocked = $true }
            if (-not $blocked) { throw 'An invalid destination URL was accepted.' }
        }
        Write-Host 'Offline self-tests passed. No HTTP requests made.' -ForegroundColor Green
    }
    finally { $fakeSecret.Dispose() }
    return
}

Write-Host 'This tests the NEW Workflow 03. Keep the live Meta callback unchanged.'
Write-Host 'It sends synthetic receipts, an unsupported CSAT event, and an invalid visitor action.'
Write-Host 'It does not send feedback text or a valid visit approval.'
if (-not $RouterUrl) { $RouterUrl = Read-Host 'Workflow 03 Meta incoming messages PRODUCTION URL (no query parameters)' }
$RouterUrl = Get-ProductionRouterUrl $RouterUrl
if (-not $PhoneNumberId) { $PhoneNumberId = Read-Host 'Shared Meta Phone Number ID (same as Routing configuration)' }
if ($PhoneNumberId -notmatch '^\d+$') { throw 'Enter the numeric Meta Phone Number ID, not the mobile number or WABA ID.' }
$appSecret = Read-Host 'Existing Meta App Secret (hidden; not the verification token)' -AsSecureString
if ($appSecret.Length -eq 0) { $appSecret.Dispose(); throw 'Meta App Secret is required.' }
$oldProtocol = [Net.ServicePointManager]::SecurityProtocol
try {
    [Net.ServicePointManager]::SecurityProtocol = $oldProtocol -bor [Net.SecurityProtocolType]::Tls12
    $receipt = New-RouterProbe -Kind receipt -SharedPhoneId $PhoneNumberId
    Assert-RouterProbe -Name 'Valid Meta signature and status receipt' -Destination $RouterUrl -Body $receipt -Secret $appSecret -ExpectedStatus 200 -ExpectedProcessed 0
    Assert-RouterProbe -Name 'Invalid Meta signature is rejected' -Destination $RouterUrl -Body $receipt -Secret $appSecret -WrongSignature -ExpectedStatus 401
    Assert-RouterProbe -Name 'CSAT handoff with unsupported non-feedback event' -Destination $RouterUrl -Body (New-RouterProbe -Kind csat -SharedPhoneId $PhoneNumberId) -Secret $appSecret -ExpectedStatus 200 -ExpectedProcessed 1
    Assert-RouterProbe -Name 'Visitor handoff with invalid non-actionable payload' -Destination $RouterUrl -Body (New-RouterProbe -Kind visitor -SharedPhoneId $PhoneNumberId) -Secret $appSecret -ExpectedStatus 200 -ExpectedProcessed 1
    Write-Host ''
    Write-Host 'Network checks passed. Now inspect the n8n executions before changing Meta:' -ForegroundColor Cyan
    Write-Host '  CSAT probe -> existing CSAT workflow -> Respond Ignored. CSAT Engine and WhatsApp send must not run.'
    Write-Host '  Visitor probe -> Workflow 02 -> Record visitor response returns HTTP 403 (expected invalid action).'
    Write-Host '  Workflow 02 must not send a WhatsApp confirmation for the synthetic probe.'
    Write-Host 'Handoff success alone does not confirm downstream decisions. Keep the live callback unchanged until these paths are verified.'
}
finally {
    $appSecret.Dispose()
    [Net.ServicePointManager]::SecurityProtocol = $oldProtocol
}
