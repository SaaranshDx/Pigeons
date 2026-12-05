# Pigeon Agnet(native)ᵃˡᵖʰᵃ

> [!WARNING]
> SUPER EARLY WHIP SUPER EARLY I REPEAT
> - the agent is in super early stage of development mostly stable but not polished
> - i'd appriciate if u use it and create an issue if u find one

> [!WARNING]
> Security warning
> - Keep `ptk_` tokens and `.pegion` and add them to the gitignore
> - Pigeon handles transport, not application authorization.

## Installation
Download the `agent.exe` binary from the latest [Release](https://github.com/SaaranshDx/pigeons/releases/) 

## Configuration

| Option    | type   | default | required | description                                                                |
|-----------|--------|---------|----------|----------------------------------------------------------------------------|
| `-Silent` | null   | `null`  | false    | supresses the console output of the agent                                  |
| `-token`  | string | `null`  | false    | the authentication token for the tunnel's identity (overrides the .pigeon) |
| `-url`    | string | `null`  | true     | the url to which the request should be forwarded to                        |

## Security considerations

A tunnel makes your local HTTP service reachable through a public endpoint.

- Do not expose development services containing sensitive information.
- Implement authentication and authorization in your application where needed.
- Avoid forwarding administrative endpoints without appropriate protection.
- Keep your agent and its dependencies updated.

Pigeon provides connectivity, not application-level access control.
