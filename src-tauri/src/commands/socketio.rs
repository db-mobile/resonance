//! Engine.IO v4 / Socket.IO v5 framing over the shared WebSocket lifecycle.
//!
//! Only the WebSocket transport is spoken: the engine URL always carries
//! `transport=websocket`, so there is no long-polling upgrade. Binary
//! attachments are reported but not reassembled.
use futures_util::{Sink, SinkExt, Stream, StreamExt};
use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;
use tokio_tungstenite::tungstenite::{Error as WsError, protocol::Message};
use url::Url;

pub(crate) const ENGINE_PATH: &str = "/socket.io/";
pub(crate) const MAIN_NAMESPACE: &str = "/";
pub(crate) const PONG: &str = "3";
const DEFAULT_PING_INTERVAL_MS: u64 = 25_000;
const DEFAULT_PING_TIMEOUT_MS: u64 = 20_000;

/// Socket.IO options carried on a WebSocket connect request.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SocketIoOptions {
    /// Sent with the namespace CONNECT packet, read by the server as `socket.handshake.auth`.
    #[serde(default)]
    pub auth: Option<Value>,
}

/// What the handshake learned, kept for the life of the connection.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SessionInfo {
    pub sid: Option<String>,
    pub heartbeat: Duration,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Inbound {
    Open(SessionInfo),
    Ping,
    Close,
    Connected(Option<String>),
    Event {
        event: String,
        args: Vec<Value>,
        ack_id: Option<u64>,
    },
    Ack {
        id: u64,
        args: Vec<Value>,
    },
    Disconnect,
    ConnectError(String),
    Binary,
    Raw(String),
    Ignore,
}

/// Maps a user URL onto the engine endpoint and the namespace it names.
///
/// The path is the namespace, as in socket.io-client. A URL that already
/// points at the engine path joins the main namespace instead of nesting it.
pub(crate) fn engine_url(url: &str) -> Result<(String, String), String> {
    let mut parsed =
        Url::parse(url.trim()).map_err(|error| format!("Invalid Socket.IO URL: {error}"))?;
    if !matches!(parsed.scheme(), "ws" | "wss") {
        return Err("Socket.IO URL must use ws://, wss://, http:// or https://".into());
    }
    let path = parsed.path().trim_end_matches('/');
    let namespace = if path.is_empty() || path == ENGINE_PATH.trim_end_matches('/') {
        MAIN_NAMESPACE.to_string()
    } else {
        path.to_string()
    };
    let kept: Vec<(String, String)> = parsed
        .query_pairs()
        .filter(|(key, _)| key != "EIO" && key != "transport")
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    parsed.set_path(ENGINE_PATH);
    parsed.set_fragment(None);
    {
        let mut query = parsed.query_pairs_mut();
        query.clear();
        query.extend_pairs(kept);
        query.append_pair("EIO", "4");
        query.append_pair("transport", "websocket");
    }
    Ok((parsed.into(), namespace))
}

fn namespace_prefix(namespace: &str) -> String {
    if namespace == MAIN_NAMESPACE {
        String::new()
    } else {
        format!("{namespace},")
    }
}

pub(crate) fn encode_connect(namespace: &str, auth: Option<&Value>) -> String {
    let payload = auth
        .filter(|value| !value.is_null())
        .map(Value::to_string)
        .unwrap_or_default();
    format!("40{}{}", namespace_prefix(namespace), payload)
}

pub(crate) fn encode_event(
    namespace: &str,
    event: &str,
    args: &[Value],
    ack_id: Option<u64>,
) -> String {
    let mut data = Vec::with_capacity(args.len() + 1);
    data.push(Value::String(event.to_string()));
    data.extend(args.iter().cloned());
    format!(
        "42{}{}{}",
        namespace_prefix(namespace),
        ack_id.map(|id| id.to_string()).unwrap_or_default(),
        Value::Array(data)
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenPacket {
    #[serde(default)]
    sid: Option<String>,
    #[serde(default)]
    ping_interval: Option<u64>,
    #[serde(default)]
    ping_timeout: Option<u64>,
}

fn parse_open(data: &str) -> Inbound {
    let Ok(open) = serde_json::from_str::<OpenPacket>(data) else {
        return Inbound::Raw(format!("0{data}"));
    };
    let interval = open.ping_interval.unwrap_or(DEFAULT_PING_INTERVAL_MS);
    let timeout = open.ping_timeout.unwrap_or(DEFAULT_PING_TIMEOUT_MS);
    Inbound::Open(SessionInfo {
        sid: open.sid,
        heartbeat: Duration::from_millis(interval.saturating_add(timeout)),
    })
}

fn connect_error_message(data: &str) -> String {
    match serde_json::from_str::<Value>(data) {
        Ok(Value::Object(map)) => map
            .get("message")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| Value::Object(map).to_string()),
        Ok(Value::String(message)) => message,
        Ok(other) => other.to_string(),
        Err(_) if data.is_empty() => "Connection refused".to_string(),
        Err(_) => data.to_string(),
    }
}

fn decode_socket_packet(packet: &str, namespace: &str) -> Inbound {
    let raw = || Inbound::Raw(format!("4{packet}"));
    let mut chars = packet.chars();
    let Some(kind) = chars.next() else {
        return raw();
    };
    let mut rest = chars.as_str();
    if matches!(kind, '5' | '6') {
        return Inbound::Binary;
    }
    let packet_namespace = if rest.starts_with('/') {
        let (ns, tail) = rest.split_once(',').unwrap_or((rest, ""));
        rest = tail;
        ns
    } else {
        MAIN_NAMESPACE
    };
    if packet_namespace != namespace {
        return Inbound::Ignore;
    }
    let digits = rest.chars().take_while(char::is_ascii_digit).count();
    let (id, data) = rest.split_at(digits);
    let id = id.parse::<u64>().ok();
    let args = || match serde_json::from_str::<Value>(data) {
        Ok(Value::Array(values)) => Some(values),
        _ => None,
    };
    match kind {
        '0' => Inbound::Connected(
            serde_json::from_str::<Value>(data)
                .ok()
                .and_then(|value| value.get("sid").and_then(Value::as_str).map(str::to_string)),
        ),
        '1' => Inbound::Disconnect,
        '2' => match args() {
            Some(mut values) if values.first().is_some_and(Value::is_string) => {
                let event = values.remove(0).as_str().unwrap_or_default().to_string();
                Inbound::Event {
                    event,
                    args: values,
                    ack_id: id,
                }
            }
            _ => raw(),
        },
        '3' => match (id, args()) {
            (Some(id), Some(args)) => Inbound::Ack { id, args },
            _ => raw(),
        },
        '4' => Inbound::ConnectError(connect_error_message(data)),
        _ => raw(),
    }
}

/// Classifies one Engine.IO text frame for the given namespace.
pub(crate) fn decode(text: &str, namespace: &str) -> Inbound {
    let mut chars = text.chars();
    match chars.next() {
        Some('0') => parse_open(chars.as_str()),
        Some('1') => Inbound::Close,
        Some('2') => Inbound::Ping,
        Some('3') | Some('5') | Some('6') => Inbound::Ignore,
        Some('4') => decode_socket_packet(chars.as_str(), namespace),
        _ => Inbound::Raw(text.to_string()),
    }
}

async fn send<S>(socket: &mut S, text: String) -> Result<(), String>
where
    S: Sink<Message, Error = WsError> + Unpin,
{
    socket
        .send(Message::text(text))
        .await
        .map_err(|error| format!("Socket.IO handshake failed: {error}"))
}

/// Runs the engine open and namespace CONNECT exchange on a freshly opened socket.
pub(crate) async fn handshake<S>(
    socket: &mut S,
    namespace: &str,
    auth: Option<&Value>,
) -> Result<SessionInfo, String>
where
    S: Stream<Item = Result<Message, WsError>> + Sink<Message, Error = WsError> + Unpin,
{
    let mut session: Option<SessionInfo> = None;
    loop {
        let frame = match socket.next().await {
            Some(Ok(frame)) => frame,
            Some(Err(error)) => return Err(format!("Socket.IO handshake failed: {error}")),
            None => {
                return Err("Server closed the connection during the Socket.IO handshake".into());
            }
        };
        let text = match frame {
            Message::Text(text) => text.to_string(),
            Message::Close(frame) => {
                let reason = frame
                    .map(|frame| frame.reason.to_string())
                    .filter(|reason| !reason.is_empty())
                    .unwrap_or_else(|| "no reason given".into());
                return Err(format!(
                    "Server closed the connection during the Socket.IO handshake ({reason})"
                ));
            }
            _ => continue,
        };
        match (decode(&text, namespace), session.clone()) {
            (Inbound::Open(info), None) => {
                session = Some(info);
                send(socket, encode_connect(namespace, auth)).await?;
            }
            (Inbound::Ping, _) => send(socket, PONG.to_string()).await?,
            (Inbound::Connected(sid), Some(mut info)) => {
                info.sid = sid.or(info.sid);
                return Ok(info);
            }
            (Inbound::ConnectError(message), _) => {
                return Err(format!("Socket.IO connection refused: {message}"));
            }
            (Inbound::Close, _) | (Inbound::Disconnect, Some(_)) => {
                return Err("Server closed the Socket.IO session during the handshake".into());
            }
            (_, None) => {
                return Err(
                    "The server did not answer with an Engine.IO open packet. Is this a Socket.IO v3/v4 server?"
                        .into(),
                );
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_url_path_is_the_namespace_and_the_engine_path_is_fixed() {
        assert_eq!(
            engine_url("ws://localhost:3000").unwrap(),
            (
                "ws://localhost:3000/socket.io/?EIO=4&transport=websocket".to_string(),
                "/".to_string()
            )
        );
        assert_eq!(
            engine_url("wss://example.com/admin/").unwrap(),
            (
                "wss://example.com/socket.io/?EIO=4&transport=websocket".to_string(),
                "/admin".to_string()
            )
        );
    }

    #[test]
    fn user_query_parameters_survive_and_engine_ones_are_replaced() {
        let (url, namespace) =
            engine_url("ws://h:1/socket.io/?token=a%20b&EIO=3&transport=polling").unwrap();
        assert_eq!(
            url,
            "ws://h:1/socket.io/?token=a+b&EIO=4&transport=websocket"
        );
        assert_eq!(namespace, "/");
    }

    #[test]
    fn a_non_websocket_url_is_rejected() {
        assert!(engine_url("ftp://h/x").is_err());
        assert!(engine_url("not a url").is_err());
    }

    #[test]
    fn connect_packets_carry_the_namespace_and_auth() {
        assert_eq!(encode_connect("/", None), "40");
        assert_eq!(encode_connect("/", Some(&Value::Null)), "40");
        assert_eq!(
            encode_connect("/admin", Some(&json!({ "token": "t" }))),
            r#"40/admin,{"token":"t"}"#
        );
    }

    #[test]
    fn events_put_the_ack_id_between_namespace_and_data() {
        assert_eq!(encode_event("/", "hello", &[], None), r#"42["hello"]"#);
        assert_eq!(
            encode_event("/chat", "msg", &[json!(1), json!({ "a": true })], Some(7)),
            r#"42/chat,7["msg",1,{"a":true}]"#
        );
    }

    #[test]
    fn engine_packets_are_classified() {
        assert_eq!(
            decode(
                r#"0{"sid":"abc","pingInterval":100,"pingTimeout":50,"maxPayload":1000}"#,
                "/"
            ),
            Inbound::Open(SessionInfo {
                sid: Some("abc".into()),
                heartbeat: Duration::from_millis(150)
            })
        );
        assert_eq!(decode("2", "/"), Inbound::Ping);
        assert_eq!(decode("2probe", "/"), Inbound::Ping);
        assert_eq!(decode("1", "/"), Inbound::Close);
        assert_eq!(decode("3", "/"), Inbound::Ignore);
        assert_eq!(decode("6", "/"), Inbound::Ignore);
        assert_eq!(decode("hello", "/"), Inbound::Raw("hello".into()));
        assert_eq!(decode("", "/"), Inbound::Raw(String::new()));
    }

    #[test]
    fn socket_packets_are_classified_for_their_namespace() {
        assert_eq!(
            decode(r#"40{"sid":"n1"}"#, "/"),
            Inbound::Connected(Some("n1".into()))
        );
        assert_eq!(
            decode(r#"40/admin,{"sid":"n2"}"#, "/admin"),
            Inbound::Connected(Some("n2".into()))
        );
        assert_eq!(decode(r#"42/other,["x"]"#, "/"), Inbound::Ignore);
        assert_eq!(decode(r#"42["x"]"#, "/admin"), Inbound::Ignore);
        assert_eq!(decode("41", "/"), Inbound::Disconnect);
        assert_eq!(decode("41/admin,", "/admin"), Inbound::Disconnect);
        assert_eq!(
            decode(r#"42["chat",{"text":"hi"},2]"#, "/"),
            Inbound::Event {
                event: "chat".into(),
                args: vec![json!({ "text": "hi" }), json!(2)],
                ack_id: None
            }
        );
        assert_eq!(
            decode(r#"42/admin,12["ping"]"#, "/admin"),
            Inbound::Event {
                event: "ping".into(),
                args: vec![],
                ack_id: Some(12)
            }
        );
        assert_eq!(
            decode(r#"433["ok",1]"#, "/"),
            Inbound::Ack {
                id: 3,
                args: vec![json!("ok"), json!(1)]
            }
        );
        assert_eq!(
            decode(r#"44{"message":"Not authorized"}"#, "/"),
            Inbound::ConnectError("Not authorized".into())
        );
        assert_eq!(
            decode(r#"44"legacy""#, "/"),
            Inbound::ConnectError("legacy".into())
        );
        assert_eq!(
            decode(r#"451-["file",{"_placeholder":true,"num":0}]"#, "/"),
            Inbound::Binary
        );
    }

    #[test]
    fn malformed_socket_packets_are_shown_raw() {
        assert_eq!(decode("42{}", "/"), Inbound::Raw("42{}".into()));
        assert_eq!(decode("42[1]", "/"), Inbound::Raw("42[1]".into()));
        assert_eq!(decode(r#"43["x"]"#, "/"), Inbound::Raw(r#"43["x"]"#.into()));
        assert_eq!(decode("4", "/"), Inbound::Raw("4".into()));
        assert_eq!(decode("49", "/"), Inbound::Raw("49".into()));
    }

    #[test]
    fn missing_heartbeat_fields_fall_back_to_the_protocol_defaults() {
        assert_eq!(
            decode(r#"0{"sid":"s"}"#, "/"),
            Inbound::Open(SessionInfo {
                sid: Some("s".into()),
                heartbeat: Duration::from_millis(45_000)
            })
        );
    }
}
