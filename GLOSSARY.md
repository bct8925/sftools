# sftools

Developer tools for Salesforce, run as a Chrome extension or a VS Code extension. It serves Salesforce developers who work across one or more orgs.

## Language

### Orgs and sign-in

**Org**:
A Salesforce environment, production or sandbox, that the user works in.

**Connection**:
A saved way for sftools to reach one **Org** as one user. In Chrome the user adds it by signing in; in VS Code it comes from the Salesforce CLI.

**Active Connection**:
The **Connection** that one open sftools window sends its requests to. Each window has its own.

**Default Org**:
The **Org** the Salesforce CLI targets by default. VS Code only, and not the same as the **Active Connection**.

**Session Type**:
The kind of sign-in the user picks for a **Connection**: **DPoP Session**, **Bearer Session** or **Legacy Session**.

**DPoP Session**:
The default **Session Type**. Its token is tied to a key on the user's device, so a copied token is no use elsewhere. It can't be used for **Streaming**.

**Bearer Session**:
A **Session Type** whose token is not tied to the device. It can be used for **Streaming**.

**Legacy Session**:
A **Session Type** that never asks for **Site Access**. It signs in through the **Proxy**, or without automatic renewal when there is no **Proxy**.

**Site Access**:
The optional Chrome permission that lets sftools call Salesforce directly, without the **Proxy**.
_Avoid_: Host access

**Connected App**:
The app registered in Salesforce that sftools signs in through, either Salesforce's older kind or its newer External Client App. A **Connection** uses the one built into sftools unless the user gives their own.
_Avoid_: Custom app

### Where it runs

**Tool**:
One of the developer tools the user opens from the home screen, such as Query, Apex or **Events**.
_Avoid_: Feature, tab

**Platform**:
The program sftools runs inside: Chrome or VS Code.

**Proxy**:
The optional program a Chrome user installs on their own computer to get **Streaming** and to reach Salesforce where Chrome blocks it. VS Code doesn't need it.
_Avoid_: Native host

### Streaming

**Events**:
The **Tool** for subscribing to **Channels** and publishing **Platform Events**.
_Avoid_: Platform Events (as the name of the tool)

**Streaming**:
Receiving messages from an **Org** as they happen, over a **Subscription**.

**Channel**:
A named source of messages in an **Org** that a user can subscribe to, such as a **Platform Event**, a **PushTopic** or a **System Topic**.

**Subscription**:
An open request to receive messages from one **Channel**.

**Platform Event**:
A Salesforce message type, standard or custom, that sftools can both publish and subscribe to.

**PushTopic**:
A **Channel** that an **Org** defines with a SOQL query.

**System Topic**:
A **Channel** that Salesforce itself provides, such as the one that announces new **Debug Logs**.

**Replay ID**:
The position of a message in its **Channel**, used to choose where a **Subscription** starts.

### Data

**Record Viewer**:
The page for viewing and editing the fields of one Salesforce record.
_Avoid_: Record page

**Bulk Export**:
Running a query as a **Bulk Job** and saving the full result as a CSV file.

**Data Import**:
Loading a CSV file into one Salesforce object with one **Import Operation**. A large file runs as several **Bulk Jobs**.

**Import Operation**:
What a **Data Import** does with each row: insert, update, upsert or delete.

**Bulk Job**:
One job that Salesforce runs through its Bulk API. A **Bulk Export** is one **Bulk Job**, and a **Data Import** is one or more.
_Avoid_: Import job

**Job Size**:
The most rows each **Bulk Job** in a **Data Import** may hold. The user sets it, and a file with more rows becomes several **Bulk Jobs**. Not the same as **Batch Size**.

**Batch Size**:
The number of rows in each batch inside a single **Bulk Job**. The user could set it in Salesforce's Bulk API v1. Bulk API v2, which **Data Import** uses, has no such setting, so **Job Size** does a similar task by making more jobs.

**Column Mapping**:
The match between one CSV column and the Salesforce field it loads into, made automatically or by the user.

### Running code

**History**:
The recent queries, Apex scripts or REST requests the user ran, kept automatically and capped in number.

**Favorite**:
A query, Apex script or REST request the user chose to keep, under a label they gave it.

**Debug Log**:
A log Salesforce writes while code runs in an **Org**.

**Trace Flag**:
A Salesforce setting that turns on **Debug Logs** for one user for a limited time.

### Project records

**LADR**:
Short for "lite ADR". A code comment that starts with `LADR:` and gives the reason for a choice in the code next to it, or says what breaks without it. A choice that shapes the whole project gets a full decision record (ADR) instead.
