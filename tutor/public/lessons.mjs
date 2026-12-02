// The scenarios are practice material. Each drill identifies an Alar word used in its target.
const lesson = (title, description, icon, script) => ({
  title, description, icon,
  drills: script.split('\n').map(line => {
    const [word, question, english, kannada, roman, alternatives = ''] = line.split('|');
    return { word, question, english, kannada, roman, alternatives: alternatives.split(';').filter(Boolean) };
  }),
});

export const lessons = {
  numbers: lesson('Numbers', 'Count, ask the price, and say how many you need.', '01', `ಒಂದು|Start with one. How do you say it aloud?|One|ಒಂದು|ondu|1
ಮೂರು|The seller asks how many. Say three.|Three|ಮೂರು|mooru|3;muru
ಹತ್ತು|You need ten. Answer in Kannada.|Ten|ಹತ್ತು|hattu|10
ಇಪ್ಪತ್ತು|The price is twenty rupees. Say the amount.|Twenty rupees|ಇಪ್ಪತ್ತು ರೂಪಾಯಿ|ippattu rupaayi|ಇಪ್ಪತ್ತು;ippattu;20`),
  everyday: lesson('Everyday phrases', 'Greet someone, introduce yourself, and ask for help.', '✦', `ನಮಸ್ಕಾರ|You meet a neighbour. Greet them.|Hello|ನಮಸ್ಕಾರ|namaskara
ಹೆಸರು|Introduce yourself as Maya.|My name is Maya.|ನನ್ನ ಹೆಸರು ಮಾಯಾ.|nanna hesaru maayaa|ನನ್ನ ಹೆಸರು ಮಾಯ; nanna hesaru maya
ಸಹಾಯ|You need help. Ask for it.|I need help.|ನನಗೆ ಸಹಾಯ ಬೇಕು.|nanage sahaaya beku|nanage sahaya beku
ಧನ್ಯವಾದ|Your neighbour helps. Thank them.|Thank you.|ಧನ್ಯವಾದಗಳು.|dhanyavaadagalu|ಧನ್ಯವಾದ;dhanyavadagalu;dhanyavaada`),
  groceries: lesson('Grocery shopping', 'Ask for ingredients, quantities, and prices at the market.', '▥', `ಅಕ್ಕಿ|The shopkeeper asks what you need. Say you need rice.|I need rice.|ನನಗೆ ಅಕ್ಕಿ ಬೇಕು.|nanage akki beku|ಅಕ್ಕಿ ಬೇಕು;akki beku
ಹಾಲು|Ask for one litre of milk.|Please give me one litre of milk.|ಒಂದು ಲೀಟರ್ ಹಾಲು ಕೊಡಿ.|ondu leetar haalu kodi|ondu litre haalu kodi
ಬೆಲೆ|You point to a bag of rice. Ask the price.|What is the price of this?|ಇದರ ಬೆಲೆ ಎಷ್ಟು?|idara bele eshtu
ತರಕಾರಿ|Ask whether there are vegetables.|Are there vegetables?|ತರಕಾರಿ ಇದೆಯಾ?|tarakaari ideyaa|tarakari ideya`),
  auto: lesson('Auto rides', 'Tell the driver your destination and ask about the fare.', '➜', `ನಿಲ್ದಾಣ|Tell the auto driver you want to go to the railway station.|Please go to the railway station.|ರೈಲು ನಿಲ್ದಾಣಕ್ಕೆ ಹೋಗಿ.|railu niladaanakke hogi|railu nildaanakke hogi
ದರ|Before you get in, ask how much the fare is.|How much is the fare?|ದರ ಎಷ್ಟು?|dara eshtu|ಬಾಡಿಗೆ ಎಷ್ಟು;baadige eshtu
ಹತ್ತಿರ|Ask if the stop is nearby.|Is the stop nearby?|ನಿಲ್ದಾಣ ಹತ್ತಿರ ಇದೆಯಾ?|nildaana hattira ideyaa
ನಿಲ್ಲು|You’ve reached your stop. Ask the driver to stop here.|Please stop here.|ಇಲ್ಲಿ ನಿಲ್ಲಿಸಿ.|illi nillisi`),
  office: lesson('Office', 'Talk about meetings, questions, and files.', '▤', `ಸಭೆ|Ask a coworker what time the meeting is.|When is the meeting?|ಸಭೆ ಯಾವಾಗ?|sabhe yaavaaga|sabhe yavaga
ಪ್ರಶ್ನೆ|You want to ask a question. Say so.|I have a question.|ನನಗೆ ಒಂದು ಪ್ರಶ್ನೆ ಇದೆ.|nanage ondu prashne ide
ಕಡತ|Ask where the file is.|Where is the file?|ಕಡತ ಎಲ್ಲಿದೆ?|kadata ellide
ಕೆಲಸ|Tell your colleague that the work is finished.|The work is finished.|ಕೆಲಸ ಮುಗಿಯಿತು.|kelasa mugiyitu`),
  food: lesson('Food & cafés', 'Order a drink, ask for water, and talk about taste.', '◉', `ನೀರು|A server comes to your table. Ask for water.|Please give me water.|ನೀರು ಕೊಡಿ.|neeru kodi
ಕಾಫಿ|Order one coffee.|Please give me one coffee.|ಒಂದು ಕಾಫಿ ಕೊಡಿ.|ondu kaafi kodi|ondu kafi kodi
ಬಿಸಿ|Ask whether the food is hot.|Is the meal hot?|ಊಟ ಬಿಸಿಯಾಗಿದೆಯಾ?|oota bisiyaagideyaa
ರುಚಿ|Tell the server it tastes good.|It tastes good.|ರುಚಿ ಚೆನ್ನಾಗಿದೆ.|ruchi chennaagide|ruchi chennagide`),
  home: lesson('At home', 'Name familiar objects and make simple requests.', '⌂', `ಕಿಟಕಿ|Ask someone to open the window.|Please open the window.|ಕಿಟಕಿ ತೆರೆಯಿರಿ.|kitaki tereyiri
ಬಾಗಿಲು|Ask someone to close the door.|Please close the door.|ಬಾಗಿಲು ಮುಚ್ಚಿ.|baagilu muchchi
ಕೀಲಿ|Ask where the key is.|Where is the key?|ಕೀಲಿ ಎಲ್ಲಿದೆ?|keeli ellide`),
  time: lesson('Time & plans', 'Talk about tomorrow, meeting times, and waiting.', '◷', `ನಾಳೆ|Make a plan to meet tomorrow.|Let’s meet tomorrow.|ನಾಳೆ ಭೇಟಿಯಾಗೋಣ.|naale bhetiyaagona
ಗಂಟೆ|Say you need one hour.|I need one hour.|ನನಗೆ ಒಂದು ಗಂಟೆ ಬೇಕು.|nanage ondu gante beku
ನಿಮಿಷ|Ask the other person to wait one minute.|Please wait a minute.|ಒಂದು ನಿಮಿಷ ಕಾಯಿರಿ.|ondu nimisha kaayiri`),
  directions: lesson('Directions', 'Ask for the way and follow simple directions.', '◇', `ನೇರ|Tell someone to go straight.|Go straight.|ನೇರವಾಗಿ ಹೋಗಿ.|neeravaagi hogi|neravaagi hogi
ಎಡ|Guide someone to turn left.|Turn left.|ಎಡಕ್ಕೆ ತಿರುಗಿ.|edakke tirugi
ಬಲ|Guide someone to turn right.|Turn right.|ಬಲಕ್ಕೆ ತಿರುಗಿ.|balakke tirugi`),
  health: lesson('Health & needs', 'Describe how you feel and ask for help.', '+', `ಜ್ವರ|Let someone know you have a fever.|I have a fever.|ನನಗೆ ಜ್ವರ ಇದೆ.|nanage jvara ide
ನೋವು|Say you have a headache.|My head hurts.|ತಲೆ ನೋವು ಇದೆ.|tale novu ide
ವೈದ್ಯ|Ask where the doctor is.|Where is the doctor?|ವೈದ್ಯರು ಎಲ್ಲಿದ್ದಾರೆ?|vaidyaru elliddaare`),
};
