import { ScoutingRegion } from '../types/game';

export interface NationalityNamePool {
  firstNames: string[];
  compoundFirstNames?: string[];
  lastNames: string[];
  nicknames?: string[];
  /** Probability of using a football nickname when allowNickname is true (0..1). */
  nicknameChance?: number;
  /** Probability of using a compound first name (0..1). */
  compoundChance?: number;
  /** Probability of using two surnames (0..1). */
  doubleLastNameChance?: number;
}

export const NAME_POOLS_BY_NATIONALITY: Record<string, NationalityNamePool> = {
  // === América do Sul ===
  Brasil: {
    firstNames: [
      'Gabriel', 'Lucas', 'Matheus', 'Enzo', 'Thiago', 'Rafael', 'Cauã', 'João',
      'Bruno', 'Vinícius', 'Rodrigo', 'Felipe', 'Gustavo', 'Guilherme', 'Henrique',
      'Pedro', 'Arthur', 'Davi', 'Bernardo', 'Heitor', 'Eduardo', 'Marcelo',
      'Fernando', 'Ricardo', 'Alexandre', 'André', 'Daniel', 'Leonardo', 'Caio',
      'Renan', 'Igor', 'Vitor', 'Luan', 'Yuri', 'Douglas', 'Diego', 'Leandro',
      'Fabrício', 'Murilo', 'Otávio', 'Samuel', 'Ruan', 'Kauan', 'Pietro',
      'Breno', 'Danilo', 'Evandro', 'Alan', 'Wellington', 'Everton', 'Wesley',
      'Patrick', 'Ramon', 'Erick', 'Emerson', 'Robson', 'Gilberto', 'Márcio',
      'Anderson', 'Adriano', 'Cássio', 'Weverton', 'Fábio', 'Renato', 'Sérgio',
    ],
    compoundFirstNames: [
      'João Pedro', 'João Victor', 'João Lucas', 'João Gabriel', 'Pedro Henrique',
      'Luiz Henrique', 'Luiz Felipe', 'Luiz Gustavo', 'Lucas Gabriel', 'Matheus Felipe',
      'Carlos Eduardo', 'Marcos Vinícius', 'Paulo Roberto', 'José Eduardo',
      'Antônio Carlos', 'Vitor Hugo', 'Caio César', 'Rafael Augusto', 'Davi Lucca',
      'Arthur Miguel', 'Enzo Gabriel', 'André Luiz', 'Gabriel Henrique',
    ],
    lastNames: [
      'Silva', 'Santos', 'Oliveira', 'Souza', 'Rodrigues', 'Ferreira', 'Alves',
      'Pereira', 'Lima', 'Gomes', 'Costa', 'Ribeiro', 'Martins', 'Carvalho',
      'Almeida', 'Lopes', 'Soares', 'Fernandes', 'Vieira', 'Barbosa', 'Rocha',
      'Dias', 'Nascimento', 'Andrade', 'Moreira', 'Nunes', 'Marques', 'Machado',
      'Mendes', 'Freitas', 'Cardoso', 'Ramos', 'Gonçalves', 'Santana', 'Teixeira',
      'Araújo', 'Melo', 'Pinto', 'Cavalcante', 'Batista', 'Cunha', 'Moura',
      'Azevedo', 'Borges', 'Corrêa', 'Campos', 'Monteiro', 'Nogueira', 'Duarte',
      'Farias', 'Rezende', 'Bezerra', 'Viana', 'Peixoto', 'Bastos', 'Siqueira',
      'Tavares', 'Pacheco', 'Fonseca', 'Magalhães', 'Rangel', 'Braga', 'Guimarães',
      'Vasconcelos', 'Medeiros', 'Sales', 'Figueiredo', 'Camargo', 'Leal',
      'Bittencourt', 'Chagas', 'Menezes', 'Queiroz', 'Dantas', 'Barros', 'Toledo',
      'Neves', 'Coelho', 'Pires', 'Xavier', 'Moraes', 'Coutinho', 'Assis',
    ],
    nicknames: [
      'Dudu', 'Juninho', 'Paulinho', 'Marquinhos', 'Pedrinho', 'Luizinho',
      'Rafinha', 'Biel', 'Vitinho', 'Léo', 'Guga', 'Neto', 'Caju', 'Tico',
      'Kiko', 'Beto', 'Toninho', 'Zeca', 'Chiquinho', 'Nando', 'Biro', 'Pita',
      'Rato', 'Galo', 'Sabiá', 'Pezinho', 'Canhoto', 'Julinho', 'Fabinho',
      'Renatinho', 'Bruninho', 'Felipinho', 'Gustavinho', 'Thiaguinho',
      'Matheuzinho', 'Serginho', 'Cadu', 'Gui', 'Jota', 'Zé',
    ],
    nicknameChance: 0.08,
    compoundChance: 0.14,
    doubleLastNameChance: 0.16,
  },
  Argentina: {
    firstNames: [
      'Julián', 'Santiago', 'Lautaro', 'Mateo', 'Nicolás', 'Facundo', 'Tomás',
      'Agustín', 'Martín', 'Franco', 'Nahuel', 'Valentín', 'Joaquín', 'Benjamín',
      'Luciano', 'Ramiro', 'Leandro', 'Gonzalo', 'Ezequiel', 'Maximiliano',
      'Federico', 'Bautista', 'Thiago', 'Matías', 'Emiliano', 'Cristian',
    ],
    lastNames: [
      'Fernández', 'González', 'Rodríguez', 'Gómez', 'López', 'Díaz', 'Martínez',
      'Pérez', 'García', 'Sánchez', 'Romero', 'Sosa', 'Álvarez', 'Torres',
      'Ruiz', 'Ramírez', 'Flores', 'Benítez', 'Acosta', 'Medina', 'Herrera',
      'Suárez', 'Aguirre', 'Giménez', 'Molina', 'Castro', 'Vega', 'Ríos',
    ],
  },
  Uruguai: {
    firstNames: [
      'Federico', 'Darwin', 'Rodrigo', 'Nicolás', 'Sebastián', 'Matías',
      'Facundo', 'Agustín', 'Maximiliano', 'Santiago', 'Joaquín', 'Lucas',
      'Manuel', 'Nahitan', 'Giorgian', 'Brian', 'Gastón', 'Emiliano',
    ],
    lastNames: [
      'Rodríguez', 'González', 'Martínez', 'Fernández', 'López', 'Pérez',
      'García', 'Sánchez', 'Silva', 'Pereira', 'Bentancur', 'Valverde',
      'Núñez', 'Giménez', 'Olivera', 'Cabrera', 'Suárez', 'Cavani',
      'De la Cruz', 'Pellistri', 'Ugarte', 'Arambarri', 'Cardozo',
    ],
  },
  Colômbia: {
    firstNames: [
      'James', 'Luis', 'Jhon', 'Yerry', 'Davinson', 'Rafael', 'Mateus',
      'Wilmar', 'Daniel', 'Camilo', 'Andrés', 'Juan', 'Carlos', 'Kevin',
      'Jefferson', 'Jorge', 'Sebastián', 'Santiago', 'Cristian', 'Miguel',
    ],
    lastNames: [
      'Rodríguez', 'Díaz', 'Martínez', 'García', 'López', 'Gómez', 'Sánchez',
      'Hernández', 'Ramírez', 'Torres', 'Vargas', 'Muñoz', 'Rojas', 'Ríos',
      'Borré', 'Uribe', 'Barrios', 'Cuadrado', 'Arias', 'Lerma', 'Córdoba',
      'Mina', 'Carrascal', 'Sinisterra',
    ],
  },
  Equador: {
    firstNames: [
      'Moisés', 'Piero', 'Enner', 'Pervis', 'Gonzalo', 'Kendry', 'Ángel',
      'Jhegson', 'Alan', 'Félix', 'Byron', 'José', 'Carlos', 'Jeremy',
      'Leonardo', 'Michael', 'Willian', 'Hernán', 'Alexander', 'Diego',
    ],
    lastNames: [
      'Caicedo', 'Hincapié', 'Valencia', 'Estupiñán', 'Plata', 'Páez',
      'Mena', 'Méndez', 'Franco', 'Torres', 'Preciado', 'Cifuentes',
      'Sarmiento', 'Pacho', 'Grueso', 'Estrada', 'Ordóñez', 'Palacios',
      'Zambrano', 'Domínguez', 'Galíndez',
    ],
  },
  Paraguai: {
    firstNames: [
      'Gustavo', 'Miguel', 'Julio', 'Ramón', 'Omar', 'Fabián', 'Mathías',
      'Andrés', 'Richard', 'Antonio', 'Derlis', 'Ángel', 'Roberto', 'Junior',
      'Diego', 'Damián', 'Hernán', 'Carlos', 'Lorenzo', 'Blas',
    ],
    lastNames: [
      'Gómez', 'Almirón', 'Enciso', 'Sosa', 'Alderete', 'Balbuena', 'Villasanti',
      'Cubas', 'Sánchez', 'Sanabria', 'González', 'Romero', 'Fernández', 'Alonso',
      'Riveros', 'Bobadilla', 'Espínola', 'Benítez', 'Martínez', 'Cardozo',
      'Báez', 'Cáceres',
    ],
  },

  // === Europa Ocidental ===
  França: {
    firstNames: [
      'Kylian', 'Antoine', 'Ousmane', 'Aurélien', 'Jules', 'Théo', 'Lucas',
      'Hugo', 'Enzo', 'Léo', 'Mathis', 'Sacha', 'Nolan', 'Yanis', 'Rayan',
      'Adrien', 'Benjamin', 'Clément', 'Florent', 'Romain', 'Olivier', 'Nabil',
    ],
    lastNames: [
      'Dupont', 'Moreau', 'Laurent', 'Lefèvre', 'Roux', 'Girard', 'Bonnet',
      'Mercier', 'Fournier', 'Gauthier', 'Chevalier', 'Perrin', 'Morin',
      'Fontaine', 'Lemaire', 'Bernard', 'Thomas', 'Robert', 'Petit', 'Durand',
      'Leroy', 'Simon', 'Michel', 'Blanc',
    ],
  },
  Espanha: {
    firstNames: [
      'Pablo', 'Carlos', 'Alejandro', 'Álvaro', 'Javier', 'Miguel', 'Sergio',
      'Marcos', 'Adrián', 'Iker', 'Unai', 'Mikel', 'Ferran', 'Dani', 'Hugo',
      'Gavi', 'Pedri', 'Raúl', 'Borja', 'David', 'Iván', 'Rubén',
    ],
    lastNames: [
      'García', 'Ruiz', 'Fernández', 'González', 'Rodríguez', 'López',
      'Martínez', 'Sánchez', 'Pérez', 'Gómez', 'Martín', 'Jiménez', 'Hernández',
      'Díaz', 'Moreno', 'Muñoz', 'Álvarez', 'Romero', 'Alonso', 'Gutiérrez',
      'Navarro', 'Torres', 'Vázquez', 'Ramos',
    ],
  },
  Inglaterra: {
    firstNames: [
      'Harry', 'Jude', 'Bukayo', 'Phil', 'Declan', 'Cole', 'Jack', 'Mason',
      'Marcus', 'Oliver', 'Liam', 'Noah', 'George', 'Charlie', 'Alfie',
      'Kieran', 'Kyle', 'Ben', 'Jordan', 'Callum', 'Harvey', 'Lewis',
    ],
    lastNames: [
      'Smith', 'Taylor', 'Jones', 'Williams', 'Brown', 'Davies', 'Evans',
      'Wilson', 'Thomas', 'Roberts', 'Johnson', 'Lewis', 'Walker', 'Robinson',
      'Wood', 'Thompson', 'White', 'Watson', 'Jackson', 'Wright', 'Green',
      'Harris', 'Cooper', 'King',
    ],
  },
  Itália: {
    firstNames: [
      'Matteo', 'Marco', 'Lorenzo', 'Alessandro', 'Federico', 'Niccolò',
      'Gianluigi', 'Andrea', 'Davide', 'Simone', 'Riccardo', 'Giacomo',
      'Leonardo', 'Gabriele', 'Tommaso', 'Edoardo', 'Filippo', 'Luca',
      'Samuele', 'Manuel', 'Christian', 'Francesco',
    ],
    lastNames: [
      'Rossi', 'Conti', 'Russo', 'Ferrari', 'Esposito', 'Bianchi', 'Romano',
      'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'De Luca',
      'Costa', 'Giordano', 'Mancini', 'Rizzo', 'Lombardi', 'Moretti',
      'Barbieri', 'Fontana', 'Santoro', 'Mariani',
    ],
  },
  Alemanha: {
    firstNames: [
      'Lukas', 'Julian', 'Joshua', 'Florian', 'Jamal', 'Kai', 'Timo', 'Leon',
      'Jonas', 'Finn', 'Niklas', 'Maximilian', 'Felix', 'Moritz', 'Jan',
      'Fabian', 'Tobias', 'Stefan', 'Sebastian', 'David', 'Nico', 'Leroy',
    ],
    lastNames: [
      'Weber', 'Keller', 'Müller', 'Schmidt', 'Schneider', 'Fischer', 'Meyer',
      'Wagner', 'Becker', 'Schulz', 'Hoffmann', 'Schäfer', 'Koch', 'Bauer',
      'Richter', 'Klein', 'Wolf', 'Schröder', 'Neumann', 'Schwarz', 'Zimmermann',
      'Braun', 'Krüger', 'Hofmann',
    ],
  },
  Portugal: {
    firstNames: [
      'Diogo', 'Rafael', 'Gonçalo', 'Vitinha', 'Nuno', 'João', 'Bernardo',
      'Bruno', 'Rúben', 'Pedro', 'Francisco', 'Tomás', 'Tiago', 'André',
      'Afonso', 'Martim', 'Rodrigo', 'Duarte', 'Miguel', 'Ricardo', 'Fábio',
    ],
    lastNames: [
      'Ferreira', 'Sousa', 'Silva', 'Santos', 'Oliveira', 'Costa', 'Pereira',
      'Rodrigues', 'Martins', 'Jesus', 'Fernandes', 'Gonçalves', 'Gomes',
      'Lopes', 'Marques', 'Alves', 'Almeida', 'Ribeiro', 'Pinto', 'Carvalho',
      'Teixeira', 'Moreira', 'Correia', 'Mendes',
    ],
  },
  Holanda: {
    firstNames: [
      'Daan', 'Sem', 'Lucas', 'Levi', 'Milan', 'Luuk', 'Bram', 'Jesse',
      'Thijs', 'Noud', 'Stijn', 'Sven', 'Joris', 'Wout', 'Teun', 'Cody',
      'Jurriën', 'Frenkie', 'Matthijs', 'Memphis', 'Denzel', 'Xavi',
    ],
    lastNames: [
      'De Vries', 'De Jong', 'Jansen', 'Van den Berg', 'Bakker', 'Janssen',
      'Visser', 'Smit', 'Meijer', 'De Boer', 'Mulder', 'De Groot', 'Bos',
      'Vos', 'Peters', 'Hendriks', 'Van Dijk', 'Dekker', 'Brouwer', 'De Wit',
      'Dijkstra', 'Smits', 'Van Leeuwen',
    ],
  },

  // === Europa Oriental ===
  Croácia: {
    firstNames: [
      'Luka', 'Mateo', 'Marcelo', 'Ivan', 'Joško', 'Lovro', 'Mario', 'Andrej',
      'Bruno', 'Ante', 'Dominik', 'Marko', 'Josip', 'Borna', 'Martin', 'Petar',
    ],
    lastNames: [
      'Modrić', 'Kovačić', 'Brozović', 'Perišić', 'Gvardiol', 'Majer',
      'Pašalić', 'Kramarić', 'Petković', 'Budimir', 'Livaković', 'Vlašić',
      'Sosa', 'Stanišić', 'Erlić', 'Horvat', 'Kovačević', 'Babić',
    ],
  },
  Sérvia: {
    firstNames: [
      'Nikola', 'Aleksandar', 'Dušan', 'Sergej', 'Luka', 'Stefan', 'Marko',
      'Filip', 'Saša', 'Strahinja', 'Predrag', 'Nemanja', 'Miloš', 'Andrija',
    ],
    lastNames: [
      'Petrović', 'Vlahović', 'Mitrović', 'Tadić', 'Milinković', 'Jović',
      'Kostić', 'Pavlović', 'Milenković', 'Lukić', 'Gudelj', 'Živković',
      'Rajković', 'Babić', 'Ilić', 'Maksimović', 'Stojanović',
    ],
  },
  Polônia: {
    firstNames: [
      'Piotr', 'Jakub', 'Jan', 'Filip', 'Kacper', 'Szymon', 'Michał', 'Wojciech',
      'Mateusz', 'Bartosz', 'Paweł', 'Krzysztof', 'Tomasz', 'Adam', 'Przemysław',
    ],
    lastNames: [
      'Nowak', 'Zieliński', 'Kowalski', 'Wiśniewski', 'Wójcik', 'Kowalczyk',
      'Kamiński', 'Lewandowski', 'Szymański', 'Woźniak', 'Dąbrowski',
      'Kozłowski', 'Jankowski', 'Mazur', 'Kwiatkowski', 'Krawczyk',
    ],
  },
  'Rep. Tcheca': {
    firstNames: [
      'Tomáš', 'Patrik', 'Jan', 'Jakub', 'Lukáš', 'Adam', 'Ondřej', 'Michal',
      'David', 'Petr', 'Marek', 'Filip', 'Pavel', 'Matěj', 'Václav',
    ],
    lastNames: [
      'Novák', 'Svoboda', 'Novotný', 'Dvořák', 'Černý', 'Procházka', 'Kučera',
      'Veselý', 'Horák', 'Němec', 'Souček', 'Schick', 'Coufal', 'Hložek',
      'Krejčí', 'Barák',
    ],
  },
  Ucrânia: {
    firstNames: [
      'Mykhailo', 'Oleksandr', 'Viktor', 'Artem', 'Illya', 'Georgiy', 'Vitaliy',
      'Roman', 'Andriy', 'Taras', 'Dmytro', 'Ruslan', 'Yevhen', 'Serhiy',
    ],
    lastNames: [
      'Zinchenko', 'Mudryk', 'Dovbyk', 'Tsygankov', 'Zabarnyi', 'Sudakov',
      'Mykolenko', 'Yaremchuk', 'Malinovskyi', 'Stepanenko', 'Shevchenko',
      'Kovalenko', 'Bondar', 'Matviyenko', 'Lunin', 'Trubin',
    ],
  },
  Geórgia: {
    firstNames: [
      'Khvicha', 'Giorgi', 'Georges', 'Davit', 'Zuriko', 'Otar', 'Luka',
      'Guram', 'Solomon', 'Budu', 'Nika', 'Levan', 'Saba', 'Anzor',
    ],
    lastNames: [
      'Kvaratskhelia', 'Mamardashvili', 'Mikautadze', 'Davitashvili',
      'Kiteishvili', 'Kashia', 'Kvirkvelia', 'Zivzivadze', 'Kochorashvili',
      'Chakvetadze', 'Kakabadze', 'Lochoshvili', 'Gvelesiani', 'Shengelia',
    ],
  },

  // === África ===
  Marrocos: {
    firstNames: [
      'Achraf', 'Hakim', 'Youssef', 'Sofyan', 'Nayef', 'Yassine', 'Brahim',
      'Azzedine', 'Noussair', 'Bilal', 'Amine', 'Selim', 'Tarek', 'Ismael',
    ],
    lastNames: [
      'Hakimi', 'Ziyech', 'En-Nesyri', 'Amrabat', 'Aguerd', 'Bounou', 'Ounahi',
      'Mazraoui', 'El Khannouss', 'Harit', 'Amallah', 'Saiss', 'Bennacer',
      'Zouhair', 'Benatia',
    ],
  },
  Senegal: {
    firstNames: [
      'Sadio', 'Kalidou', 'Pape', 'Ismaïla', 'Iliman', 'Idrissa', 'Cheikh',
      'Moussa', 'Abdou', 'Nicolas', 'Habib', 'Boulaye', 'Oumar', 'Lamine',
    ],
    lastNames: [
      'Mané', 'Koulibaly', 'Sarr', 'Gueye', 'Ndiaye', 'Diallo', 'Niakhaté',
      'Jackson', 'Diallo', 'Dia', 'Mendy', 'Diouf', 'Ciss', 'Seck', 'Faye',
    ],
  },
  Nigéria: {
    firstNames: [
      'Victor', 'Ademola', 'Alex', 'Wilfred', 'Samuel', 'Kelechi', 'Calvin',
      'Ola', 'Stanley', 'Frank', 'Tolu', 'Terem', 'Taiwo', 'Umar',
    ],
    lastNames: [
      'Osimhen', 'Lookman', 'Iwobi', 'Ndidi', 'Chukwueze', 'Iheanacho',
      'Bassey', 'Aina', 'Nwabali', 'Onyeka', 'Moffi', 'Awoniyi', 'Sadiq',
      'Eze', 'Osho', 'Musa',
    ],
  },
  'Costa do Marfim': {
    firstNames: [
      'Franck', 'Sébastien', 'Simon', 'Seko', 'Ousmane', 'Evan', 'Nicolas',
      'Amadou', 'Koffi', 'Ibrahim', 'Serge', 'Odilon', 'Wilfried', 'Max',
    ],
    lastNames: [
      'Kessié', 'Haller', 'Adingra', 'Fofana', 'Diomande', 'Ndicka', 'Pépé',
      'Traoré', 'Sangaré', 'Aurier', 'Kossounou', 'Zaha', 'Gradel', 'Konaté',
      'Bailly', 'Boly',
    ],
  },
  Camarões: {
    firstNames: [
      'André', 'Vincent', 'Bryan', 'Karl', 'Eric', 'Martin', 'Olivier',
      'Nicolas', 'Samuel', 'Carlos', 'Georges', 'Jean', 'Nouhou', 'Harold',
    ],
    lastNames: [
      'Onana', 'Anguissa', 'Aboubakar', 'Mbeumo', 'Toko Ekambi', 'Choupo-Moting',
      'Hongla', 'Ntcham', 'Baleba', 'Nkoudou', 'Tolo', 'Moukoudi', 'Castelletto',
      'Wooh', 'Ngadeu',
    ],
  },
  Gana: {
    firstNames: [
      'Mohammed', 'Thomas', 'Iñaki', 'Jordan', 'Tariq', 'Antoine', 'Ernest',
      'Kamaldeen', 'Abdul', 'Kofi', 'Kwame', 'Daniel', 'Gideon', 'Lawrence',
    ],
    lastNames: [
      'Kudus', 'Partey', 'Williams', 'Ayew', 'Lamptey', 'Semenyo', 'Nuamah',
      'Sulemana', 'Fatawu', 'Mensah', 'Amartey', 'Djiku', 'Salisu', 'Ati-Zigi',
      'Owusu', 'Boateng',
    ],
  },

  // === Ásia & Oceania ===
  Japão: {
    firstNames: [
      'Haruto', 'Ren', 'Kento', 'Sora', 'Daiki', 'Kaoru', 'Takefusa', 'Wataru',
      'Ritsu', 'Takumi', 'Junya', 'Ayase', 'Hidemasa', 'Ko', 'Hiroki',
    ],
    lastNames: [
      'Tanaka', 'Mitoma', 'Kubo', 'Endo', 'Doan', 'Minamino', 'Ito', 'Ueda',
      'Morita', 'Itakura', 'Suzuki', 'Kamada', 'Tomiyasu', 'Maeda', 'Hatate',
      'Sakai', 'Yoshida',
    ],
  },
  'Coreia do Sul': {
    firstNames: [
      'Min-jae', 'Ji-hoon', 'Kang-in', 'Hee-chan', 'Jae-sung', 'In-beom',
      'Young-gwon', 'Seung-gyu', 'Gue-sung', 'Woo-young', 'Jin-su', 'Tae-hwan',
    ],
    lastNames: [
      'Kim', 'Lee', 'Son', 'Hwang', 'Jung', 'Park', 'Cho', 'Yoon', 'Jang',
      'Lim', 'Han', 'Shin', 'Kwon', 'Song',
    ],
  },
  Austrália: {
    firstNames: [
      'Lachlan', 'Callum', 'Jackson', 'Harry', 'Mitchell', 'Riley', 'Craig',
      'Mathew', 'Aziz', 'Aaron', 'Martin', 'Jordan', 'Cameron', 'Aiden',
    ],
    lastNames: [
      'Irvine', 'Souttar', 'Duke', 'McGree', 'Goodwin', 'Ryan', 'Behich',
      'Mooy', 'Boyle', 'Bos', 'Burgess', 'O\'Neill', 'Baccus', 'Rowles',
    ],
  },
  Irã: {
    firstNames: [
      'Ali', 'Mehdi', 'Sardar', 'Alireza', 'Saeid', 'Saman', 'Shoja',
      'Ramin', 'Milad', 'Hossein', 'Mohammad', 'Karim', 'Omid', 'Amir',
    ],
    lastNames: [
      'Taremi', 'Azmoun', 'Jahanbakhsh', 'Ezatolahi', 'Ghoddos', 'Khalilzadeh',
      'Rezaeian', 'Mohammadi', 'Hosseini', 'Beiranvand', 'Ansarifard', 'Noorafkan',
      'Gholizadeh', 'Amiri',
    ],
  },
  'Arábia Saudita': {
    firstNames: [
      'Salem', 'Salman', 'Firas', 'Saud', 'Hassan', 'Mohamed', 'Ali',
      'Yasser', 'Abdulelah', 'Nasser', 'Abdullah', 'Khalid', 'Sultan', 'Fahad',
    ],
    lastNames: [
      'Al-Dawsari', 'Al-Faraj', 'Al-Buraikan', 'Abdulhamid', 'Tambakti',
      'Kanno', 'Al-Bulaihi', 'Al-Shahrani', 'Al-Malki', 'Al-Shehri',
      'Al-Owais', 'Al-Ghannam', 'Al-Muwallad', 'Al-Abed',
    ],
  },

  // === América do Norte ===
  'Estados Unidos': {
    firstNames: [
      'Tyler', 'Weston', 'Christian', 'Giovanni', 'Brenden', 'Yunus', 'Folarin',
      'Antonee', 'Sergiño', 'Chris', 'Matt', 'Caleb', 'Ricardo', 'Tim',
      'Jordan', 'Walker', 'Josh', 'Brendan', 'Mark', 'DeAndre',
    ],
    lastNames: [
      'Adams', 'McKennie', 'Pulisic', 'Reyna', 'Aaronson', 'Musah', 'Balogun',
      'Robinson', 'Dest', 'Richards', 'Turner', 'Pepi', 'Weah', 'Morris',
      'Zimmerman', 'Sargent', 'Brooks', 'Yedlin', 'Ream', 'Cardoso',
    ],
  },
  Canadá: {
    firstNames: [
      'Alphonso', 'Jonathan', 'Stephen', 'Cyle', 'Tajon', 'Alistair', 'Moïse',
      'Ismaël', 'Richie', 'Derek', 'Maxime', 'Dayne', 'Jacob', 'Liam', 'Samuel',
    ],
    lastNames: [
      'Davies', 'David', 'Eustáquio', 'Larin', 'Buchanan', 'Johnston', 'Bombito',
      'Koné', 'Laryea', 'Cornelius', 'Crépeau', 'St. Clair', 'Shaffelburg',
      'Millar', 'Piette', 'Osorio',
    ],
  },
  México: {
    firstNames: [
      'Santiago', 'Diego', 'Mateo', 'Edson', 'Hirving', 'Raúl', 'Orbelín',
      'Luis', 'César', 'Johan', 'Jorge', 'Guillermo', 'Carlos', 'Jesús',
      'Alexis', 'Erick', 'Julián', 'Roberto', 'Uriel', 'Marcel',
    ],
    lastNames: [
      'Giménez', 'Álvarez', 'Lozano', 'Jiménez', 'Pineda', 'Chávez', 'Montes',
      'Vásquez', 'Sánchez', 'Ochoa', 'Rodríguez', 'Gallardo', 'Romo', 'Vega',
      'Gutiérrez', 'Quiñones', 'Alvarado', 'Antuna', 'Ruiz', 'Hernández',
    ],
  },
};

export interface GeneratePersonNameOptions {
  allowNickname?: boolean;
  usedNames?: Set<string>;
}

function pickFrom<T>(arr: T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function getPoolForNationality(nationality: string): NationalityNamePool {
  const trimmed = typeof nationality === 'string' ? nationality.trim() : '';
  const pool = NAME_POOLS_BY_NATIONALITY[trimmed];
  if (!trimmed || !pool) {
    throw new Error(
      `Unsupported or missing nationality for name generation: "${nationality}"`,
    );
  }
  return pool;
}

function buildSingleCandidateName(
  pool: NationalityNamePool,
  rng: () => number,
  allowNickname: boolean,
): string {
  // 1. Optional football nickname (mainly for Brazil)
  if (
    allowNickname &&
    pool.nicknames &&
    pool.nicknames.length > 0 &&
    pool.nicknameChance &&
    rng() < pool.nicknameChance
  ) {
    return pickFrom(pool.nicknames, rng);
  }

  // 2. First name (or compound first name)
  const useCompound =
    Boolean(pool.compoundFirstNames && pool.compoundFirstNames.length > 0) &&
    Boolean(pool.compoundChance) &&
    rng() < (pool.compoundChance ?? 0);

  const first = useCompound
    ? pickFrom(pool.compoundFirstNames!, rng)
    : pickFrom(pool.firstNames, rng);

  // 3. Last name (or two distinct last names)
  const last1 = pickFrom(pool.lastNames, rng);
  const useDoubleLast =
    pool.lastNames.length > 1 &&
    Boolean(pool.doubleLastNameChance) &&
    rng() < (pool.doubleLastNameChance ?? 0);

  if (useDoubleLast) {
    let last2 = pickFrom(pool.lastNames, rng);
    if (last2 === last1) {
      last2 = pool.lastNames[(pool.lastNames.indexOf(last1) + 1) % pool.lastNames.length];
    }
    return `${first} ${last1} ${last2}`;
  }

  return `${first} ${last1}`;
}

/**
 * Generates a culturally coherent person name for the given nationality.
 * Deterministic for the same RNG state.
 * Softly avoids repeating names already present in `usedNames` (up to 6 retries).
 */
export function generatePersonNameForNationality(
  nationality: string,
  rng: () => number,
  options: GeneratePersonNameOptions = {},
): string {
  const allowNickname = options.allowNickname ?? true;
  const usedNames = options.usedNames;
  const pool = getPoolForNationality(nationality);

  let candidate = buildSingleCandidateName(pool, rng, allowNickname);
  if (usedNames && usedNames.has(candidate)) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const next = buildSingleCandidateName(pool, rng, allowNickname);
      if (!usedNames.has(next)) {
        candidate = next;
        break;
      }
      candidate = next;
    }
  }
  return candidate;
}

/**
 * Checks whether a procedurally generated name is coherent with the given nationality's pool.
 * Supports single nicknames, first + last, compound first + last, and first + two lasts.
 */
export function isNameCoherentWithNationality(name: string, nationality: string): boolean {
  const pool = NAME_POOLS_BY_NATIONALITY[nationality];
  if (!pool) return false;
  const trimmed = name.trim();
  if (!trimmed) return false;

  // Nickname match
  if (pool.nicknames && pool.nicknames.includes(trimmed)) {
    return true;
  }

  // Compound first name + last name(s)
  if (pool.compoundFirstNames) {
    for (const compound of pool.compoundFirstNames) {
      if (trimmed.startsWith(`${compound} `)) {
        const rest = trimmed.slice(compound.length + 1);
        if (matchesLastNames(rest, pool.lastNames)) return true;
      }
    }
  }

  // Simple first name + last name(s)
  for (const first of pool.firstNames) {
    if (trimmed.startsWith(`${first} `)) {
      const rest = trimmed.slice(first.length + 1);
      if (matchesLastNames(rest, pool.lastNames)) return true;
    }
  }

  return false;
}

function matchesLastNames(rest: string, lastNames: string[]): boolean {
  if (lastNames.includes(rest)) return true;
  // Check two surnames separated by a space
  for (const last1 of lastNames) {
    if (rest.startsWith(`${last1} `)) {
      const last2 = rest.slice(last1.length + 1);
      if (lastNames.includes(last2)) return true;
    }
  }
  return false;
}

/**
 * Helper to derive a deduplicated flat list of first or last names for a region
 * from the canonical nationality pools (for backwards compatibility).
 */
export function buildRegionNameList(
  nationalities: string[],
  kind: 'firstNames' | 'lastNames',
): string[] {
  const set = new Set<string>();
  for (const nat of nationalities) {
    const pool = NAME_POOLS_BY_NATIONALITY[nat];
    if (!pool) continue;
    for (const item of pool[kind]) {
      set.add(item);
    }
  }
  return Array.from(set);
}

/**
 * Picks a nationality for a procedural player, ensuring Brazil is strongly
 * dominant for Brazilian clubs while allowing realistic foreign diversity.
 */
export function pickNationalityForRegion(
  region: ScoutingRegion,
  nationalitiesByRegion: Record<ScoutingRegion, string[]>,
  rng: () => number,
  clubCountry?: string,
  countryToRegion?: Record<string, ScoutingRegion>,
): string {
  const nats = nationalitiesByRegion[region];
  if (clubCountry && countryToRegion && countryToRegion[clubCountry] === region) {
    // Brazil stays strongly dominant for Brazilian clubs (92%); other clubs keep ~84% local
    const localChance = clubCountry === 'Brasil' ? 0.92 : 0.84;
    if (rng() < localChance) {
      return clubCountry;
    }
  } else if (region === 'América do Sul' && !clubCountry && rng() < 0.55) {
    // Even without a club context, South America in a Brazilian-focused sim leans Brazilian
    return 'Brasil';
  }
  return pickFrom(nats, rng);
}
