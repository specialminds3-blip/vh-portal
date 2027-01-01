<?php
declare(strict_types=1);
// Vores Hverdag, iCal-kalenderforbindelse. Modtager kun Google Kalenderens private iCal-link.
// Ingen kalenderfiler eller adresser gemmes af denne funktion.
ini_set('display_errors','0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private, max-age=0');
header('Pragma: no-cache');
header('Referrer-Policy: no-referrer');
header('X-Content-Type-Options: nosniff');

function reply(int $status,array $body): void {
    http_response_code($status);
    echo json_encode($body,JSON_UNESCAPED_UNICODE|JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
function reject(int $status,string $error): void {reply($status,['ok'=>false,'error'=>$error]);}

if(($_SERVER['REQUEST_METHOD']??'')!=='POST')reject(405,'Brug POST.');
$host=strtolower($_SERVER['HTTP_HOST']??'');
if(!in_array($host,['voreshverdagapp.dk','www.voreshverdagapp.dk'],true)||
   ($_SERVER['HTTP_ORIGIN']??'')!=='https://'.$host)reject(403,'Adgang afvist.');
if(stripos($_SERVER['CONTENT_TYPE']??'','application/json')!==0)reject(415,'Ugyldigt format.');
$input=file_get_contents('php://input',false,null,0,4097);
if(!is_string($input)||strlen($input)>4096)reject(413,'Anmodningen er for stor.');
$q=json_decode($input,true);
$url=is_array($q)?($q['url']??null):null;
if(!is_string($url)||strlen($url)>2000)reject(400,'Indsæt den hemmelige iCal-adresse.');
// Tillad kun det præcise, almindelige Google Calendar iCal-endpoint.
// Ingen vilkårlige URL'er, redirects, query strings, brugeroplysninger eller porte.
if(!preg_match('~\Ahttps://calendar\.google\.com/calendar/ical/([A-Za-z0-9._+@%-]{1,512})/private-([A-Za-z0-9_-]{16,128})/basic\.ics\z~D',$url,$m))
    reject(400,'Brug den hemmelige iCal-adresse fra Google Kalender (ikke den offentlige).');
$id=rawurldecode($m[1]);
if(!preg_match('~\A[A-Za-z0-9._+-]{1,250}@[A-Za-z0-9.-]{1,100}\z~D',$id))reject(400,'Ugyldigt kalender-ID i linket.');
$target='https://calendar.google.com/calendar/ical/'.rawurlencode($id).'/private-'.$m[2].'/basic.ics';

if(!function_exists('curl_init'))reject(503,'PHP cURL er ikke tilgængelig på webhotellet.');
// Kort rategrænse i privat temp-område. Ingen URL, nøgle eller kalenderdata gemmes.
$directory=rtrim(sys_get_temp_dir(),DIRECTORY_SEPARATOR).DIRECTORY_SEPARATOR.'vh-ical-limit-'.substr(hash('sha256',__DIR__),0,32);
if(!is_dir($directory)){@mkdir($directory,0700);clearstatcache(true,$directory);}
$real=realpath($directory);$root=realpath($_SERVER['DOCUMENT_ROOT']??'');
if($real===false||($root!==false&&($real===$root||strpos($real,$root.DIRECTORY_SEPARATOR)===0))||
   is_link($directory)||!is_dir($directory)||
   (function_exists('posix_geteuid')&&fileowner($directory)!==posix_geteuid())||
   ((fileperms($directory)&0777)!==0700&&!@chmod($directory,0700)))reject(503,'Privat serverlager er ikke tilgængeligt.');
$oldMask=umask(0077);
$lockPath=$directory.'/limit.lock';
if(is_link($lockPath))reject(503,'Serverlageret er ikke tilgængeligt.');
$lock=@fopen($lockPath,'c+');
if(!$lock||!flock($lock,LOCK_EX))reject(503,'Serveren er optaget.');
$old=stream_get_contents($lock);
$limits=is_string($old)?json_decode($old,true):null;
$minute=intdiv(time(),60);
if(!is_array($limits)||($limits['minute']??null)!==$minute)$limits=['minute'=>$minute,'total'=>0,'ips'=>[]];
$ip=hash('sha256',(string)($_SERVER['REMOTE_ADDR']??'unknown'));
if($limits['total']>=60||($limits['ips'][$ip]??0)>=15){
    flock($lock,LOCK_UN);fclose($lock);umask($oldMask);
    reject(429,'For mange kalenderforespørgsler. Vent et minut.');
}
$limits['total']++;
$limits['ips'][$ip]=($limits['ips'][$ip]??0)+1;
rewind($lock);
$ok=ftruncate($lock,0)&&fwrite($lock,(string)json_encode($limits))!==false&&fflush($lock);
flock($lock,LOCK_UN);fclose($lock);umask($oldMask);
if(!$ok)reject(503,'Serverlageret kunne ikke opdateres.');

$body='';$tooLarge=false;
$curl=curl_init($target);
if($curl===false)reject(503,'Kalenderforbindelsen kunne ikke startes.');
curl_setopt_array($curl,[
    CURLOPT_HTTPGET=>true,
    CURLOPT_FOLLOWLOCATION=>false,
    CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
    CURLOPT_SSL_VERIFYPEER=>true,
    CURLOPT_SSL_VERIFYHOST=>2,
    CURLOPT_CONNECTTIMEOUT=>5,
    CURLOPT_TIMEOUT=>12,
    CURLOPT_HTTPHEADER=>['Accept: text/calendar','Cache-Control: no-cache'],
    CURLOPT_ENCODING=>'',
    CURLOPT_WRITEFUNCTION=>function($handle,string $chunk) use (&$body,&$tooLarge): int {
        if(strlen($body)+strlen($chunk)>2*1024*1024){$tooLarge=true;return 0;}
        $body.=$chunk;return strlen($chunk);
    }
]);
$success=curl_exec($curl);
$status=(int)curl_getinfo($curl,CURLINFO_HTTP_CODE);
curl_close($curl);
if($tooLarge)reject(413,'Kalenderen er for stor. Brug en lille, særskilt kalender til beskeder.');
if($status===401||$status===403||$status===404)reject(400,'Google afviste linket. Kopiér den hemmelige iCal-adresse igen.');
if($success===false||$status!==200)reject(502,'Kunne ikke hente kalenderen fra Google lige nu.');
if(!preg_match('/\A(?:\xEF\xBB\xBF)?BEGIN:VCALENDAR(?:\r?\n)/i',$body)||
   !preg_match('/(?:\r?\n)END:VCALENDAR\s*\z/i',$body))reject(502,'Google returnerede ikke en gyldig iCal-fil.');
reply(200,['ok'=>true,'ical'=>$body]);
